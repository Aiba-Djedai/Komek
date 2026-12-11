import {
  FirebaseError,
  initializeApp,
  type FirebaseOptions,
} from "firebase/app";
import {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  deleteUser,
  EmailAuthProvider,
  reauthenticateWithCredential,
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  type User as Account,
} from "firebase/auth";
import {
  addDoc,
  collection,
  collectionGroup,
  connectFirestoreEmulator,
  doc,
  limit,
  getDoc,
  getDocs,
  getFirestore,
  increment,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore/lite";
import {
  categoryDefinitions,
  inferCity,
  normalizeCity,
} from "../../shared/catalog.ts";
import { translate, type Language } from "../../shared/translate.ts";
import { isProjectImage } from "../../shared/images.ts";
import { receptionOpeningError } from "../../shared/reception.ts";
import type { Application, Event, User } from "../types";

const connectionError = "Ошибка соединения.";
const signInRequired = "Войдите в аккаунт, чтобы продолжить.";
const wrongCredentials = "Неверный email или пароль.";
const duplicateEmail = "Этот email уже зарегистрирован.";
const emulator =
  import.meta.env.DEV && import.meta.env.VITE_FIREBASE_EMULATORS === "true";
const localProject = "demo-komek";

async function initialize() {
  let config: FirebaseOptions;
  if (emulator) {
    config = {
      projectId: localProject,
      apiKey: "demo-key",
      appId: "demo-komek",
    };
  } else {
    const response = await fetch("/__/firebase/init.json");
    if (!response.ok) throw Error(connectionError);
    config = await response.json();
  }
  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getFirestore(app);
  if (emulator) {
    const host = location.hostname;
    connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
    connectFirestoreEmulator(db, host, 8180);
  }
  await auth.authStateReady();
  return { auth, db };
}

let connection: ReturnType<typeof initialize> | undefined;
type Firebase = Awaited<ReturnType<typeof initialize>>;
const services = () =>
  (connection ??= initialize().catch(() => {
    connection = undefined;
    throw Error(connectionError);
  }));

type Input = Record<string, unknown>;
type Profile = Omit<User, "id"> & { consent: true };
const emailPattern = /^\S+@\S+\.\S+$/;
const contactPattern = /^(@[a-zA-Z0-9_]{3,}|[^\s@]+@[^\s@]+\.[^\s@]+)$/;
const clean = (v: unknown, max: number) => String(v ?? "").slice(0, max);
const iso = (v: Timestamp) => v.toDate().toISOString();
const optionalIso = (v: Timestamp | null) => v && iso(v);
const authCode = (e: unknown, code: string) =>
  e instanceof FirebaseError && e.code === `auth/${code}`;

function nameInput(value: unknown, message: string) {
  if (
    typeof value !== "string" ||
    value.trim().length < 2 ||
    value.length > 100
  )
    throw Error(message);
  return value.trim();
}

async function getProfile({ db }: Firebase, account: Account) {
  const profile = await getDoc(doc(db, "profiles", account.uid));
  if (profile.exists())
    return { ...(profile.data() as Profile), id: account.uid };
  // Recover the last Auth step if Firestore was cleaned before a connection loss.
  try {
    if (localStorage.getItem("komek-deleting-account") === account.uid) {
      return {
        id: account.uid,
        role: "volunteer" as const,
        deleting: true,
        email: account.email || "",
        name: account.email || "",
        university: "",
        contact: "",
        bio: "",
        consent: true as const,
      };
    }
  } catch {
    /* Storage can be disabled by the browser. */
  }
  return null;
}

async function saveProfile({ db }: Firebase, uid: string, values: Profile) {
  const batch = writeBatch(db);
  batch.set(doc(db, "profiles", uid), values);
  if (values.role === "organization")
    batch.set(doc(db, "organizations", uid), { name: values.name });
  await batch.commit();
  return { ...values, id: uid };
}

async function login(firebase: Firebase, { email, password }: Input) {
  const { auth } = firebase;
  if (typeof password !== "string" || password.length > 128)
    throw Error(wrongCredentials);
  const { user: account } = await signInWithEmailAndPassword(
    auth,
    String(email ?? "")
      .trim()
      .toLowerCase(),
    password,
  );
  const user = await getProfile(firebase, account);
  if (!user) {
    await signOut(auth);
    throw Error("Завершите регистрацию, используя тот же email.");
  }
  return { user };
}

async function register(firebase: Firebase, values: Input) {
  const { auth, db } = firebase;
  const { role, email, password } = values;
  if (role !== "volunteer" && role !== "organization")
    throw Error("Выберите роль.");
  const name = nameInput(
    values.name,
    "Укажите имя или название организации (2–100 символов).",
  );
  if (
    typeof email !== "string" ||
    !emailPattern.test(email) ||
    email.length > 200
  )
    throw Error("Укажите корректный email.");
  if (
    typeof password !== "string" ||
    password.length < 8 ||
    password.length > 128
  )
    throw Error("Пароль должен содержать от 8 до 128 символов.");
  if (values.consent !== true)
    throw Error("Необходимо согласие на обработку данных.");

  const normalizedEmail = email.trim().toLowerCase();
  let account: Account;
  try {
    ({ user: account } = await createUserWithEmailAndPassword(
      auth,
      normalizedEmail,
      password,
    ));
  } catch (e) {
    if (!authCode(e, "email-already-in-use")) throw e;
    // The Firebase Auth sign-up can succeed before the profile write. Verify
    // the existing password before attempting to finish an interrupted sign-up.
    try {
      ({ user: account } = await signInWithEmailAndPassword(
        auth,
        normalizedEmail,
        password,
      ));
    } catch (signInError) {
      if (
        ["invalid-credential", "wrong-password", "user-not-found"].some(
          (code) => authCode(signInError, code),
        )
      )
        throw Error(duplicateEmail);
      throw signInError;
    }
  }

  const profile: Profile = {
    role,
    email: normalizedEmail,
    name,
    consent: true,
    university: clean(values.university, 200),
    contact: clean(values.contact, 200),
    bio: "",
  };
  try {
    await runTransaction(db, async (transaction) => {
      const ref = doc(db, "profiles", account.uid);
      if ((await transaction.get(ref)).exists()) throw Error(duplicateEmail);
      transaction.set(ref, profile);
      if (role === "organization")
        transaction.set(doc(db, "organizations", account.uid), { name });
    });
  } catch (error) {
    await signOut(auth);
    throw error;
  }
  return { user: { ...profile, id: account.uid } };
}

async function readEvents({ db, auth }: Firebase) {
  const events = await getDocs(collection(db, "events"));
  const ids = [
    ...new Set(
      events.docs.map((event) => event.data().organization_id as string),
    ),
  ];
  const names = new Map(
    await Promise.all(
      ids.map(async (id) => {
        const snapshot = await getDoc(doc(db, "organizations", id));
        return [id, snapshot.data()?.name || ""] as const;
      }),
    ),
  );
  return events.docs
    .filter(
      (snapshot) =>
        !snapshot.data().deleting ||
        snapshot.data().organization_id === auth.currentUser?.uid,
    )
    .map((snapshot) => {
      const data = snapshot.data();
      return {
        ...data,
        id: snapshot.id,
        organization: names.get(data.organization_id) || "",
        starts_at: iso(data.starts_at),
        deadline: iso(data.deadline),
        created_at: iso(data.created_at),
        closed: Number(data.closed),
      } as Event;
    })
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
}

function eventInput(body: Input, previous?: DocumentData) {
  const { title, description, category, location, starts_at, deadline } = body;
  if (
    typeof title !== "string" ||
    title.trim().length < 4 ||
    title.length > 150
  )
    throw Error("Название: от 4 до 150 символов.");
  if (
    typeof description !== "string" ||
    description.length < 20 ||
    description.length > 10000
  )
    throw Error("Описание: от 20 до 10 000 символов.");
  if (!categoryDefinitions.some(({ id }) => id === category))
    throw Error("Выберите категорию.");
  if (
    typeof location !== "string" ||
    location.trim().length < 3 ||
    location.length > 300
  )
    throw Error("Укажите место проведения.");
  const city = body.city ?? (inferCity(location) || previous?.city || "");
  if (
    typeof city !== "string" ||
    city.trim().length < 2 ||
    city.trim().length > 100
  )
    throw Error("Укажите город (2–100 символов).");
  const start = new Date(String(starts_at));
  const end = new Date(String(deadline));
  if (!(start.getTime() > Date.now() && end < start))
    throw Error("Событие должно быть в будущем, а дедлайн — раньше начала.");
  const hours = Number(body.hours);
  const capacity = Number(body.capacity);
  if (
    !Number.isInteger(capacity) ||
    capacity < 1 ||
    capacity > 10000 ||
    !(hours > 0 && hours <= 168)
  )
    throw Error("Проверьте количество мест (1–10 000) и часов (до 168).");
  const image = body.image || "/images/planting.png";
  if (!isProjectImage(image))
    throw Error("Выберите корректную фотографию проекта.");
  return {
    title,
    description,
    category,
    location,
    city: normalizeCity(city),
    hours,
    capacity,
    starts_at: Timestamp.fromDate(start),
    deadline: Timestamp.fromDate(end),
    image,
    requirements: clean(body.requirements, 2000),
  };
}

async function editEvent(
  { db }: Firebase,
  id: string,
  uid: string,
  body: Input,
) {
  await runTransaction(db, async (transaction) => {
    const ref = doc(db, "events", id);
    const event = (await transaction.get(ref)).data();
    if (!event) throw Error("Событие не найдено.");
    if (event.organization_id !== uid)
      throw Error("У вас нет доступа к этому событию.");
    if (event.deleting) throw Error("Проект удаляется.");
    if (typeof body.closed === "boolean" && Object.keys(body).length === 1) {
      if (!body.closed) {
        const error = receptionOpeningError({
          ...event,
          starts_at: iso(event.starts_at),
          deadline: iso(event.deadline),
        } as Event);
        if (error) throw Error(error);
      }
      transaction.update(ref, { closed: body.closed });
    } else {
      const values = eventInput(body, event);
      if (values.capacity < event.occupied)
        throw Error(
          "Количество мест не может быть меньше числа принятых участников.",
        );
      if (body.closed === false) {
        const error = receptionOpeningError({
          ...values,
          occupied: event.occupied,
          starts_at: iso(values.starts_at),
          deadline: iso(values.deadline),
        });
        if (error) throw Error(error);
      }
      transaction.update(ref, {
        ...values,
        ...(typeof body.closed === "boolean" ? { closed: body.closed } : {}),
      });
    }
  });
}

// Lock before removing bounded batches. The lock survives a failed request,
// so the owner can resume without allowing new applications in the meantime.
async function deleteEvent({ db }: Firebase, id: string, uid: string) {
  const ref = doc(db, "events", id);
  await runTransaction(db, async (transaction) => {
    const event = (await transaction.get(ref)).data();
    if (!event) return;
    if (event.organization_id !== uid)
      throw Error("У вас нет доступа к этому событию.");
    transaction.update(ref, { deleting: true, closed: true });
  });
  // Repeating an already completed deletion is harmless.
  if (!(await getDoc(ref)).exists()) return;
  const applicants = query(collection(ref, "applicants"), limit(100));
  let snapshots = await getDocs(applicants);
  while (!snapshots.empty) {
    const batch = writeBatch(db);
    snapshots.docs.forEach(({ ref }) => batch.delete(ref));
    await batch.commit();
    snapshots = await getDocs(applicants);
  }
  const batch = writeBatch(db);
  batch.delete(doc(db, "eventActivity", id));
  batch.delete(ref);
  await batch.commit();
}

async function apply(
  { db }: Firebase,
  eventId: string,
  uid: string,
  body: Input,
) {
  if (body.consent !== true)
    throw Error("Необходимо согласие на обработку персональных данных.");
  const { full_name, university, contact } = body;
  if (
    typeof full_name !== "string" ||
    full_name.trim().length < 2 ||
    full_name.length > 200 ||
    typeof university !== "string" ||
    university.trim().length < 2 ||
    university.length > 200 ||
    typeof contact !== "string" ||
    contact.length > 200 ||
    !contactPattern.test(contact)
  )
    throw Error("Укажите имя, университет и Telegram (@username) или email.");

  const eventRef = doc(db, "events", eventId);
  const applicationRef = doc(eventRef, "applicants", uid);
  await runTransaction(db, async (transaction) => {
    const event = (await transaction.get(eventRef)).data();
    if (!event || event.deleting) throw Error("Событие не найдено.");
    if (
      event.closed ||
      event.deadline.toMillis() <= Date.now() ||
      event.starts_at.toMillis() <= Date.now()
    )
      throw Error("Приём заявок закрыт.");
    if (event.occupied >= event.capacity) throw Error("Все места уже заняты.");
    if ((await transaction.get(applicationRef)).exists())
      throw Error("Вы уже подали заявку на это событие.");
    transaction.set(applicationRef, {
      event_id: eventId,
      user_id: uid,
      organization_id: event.organization_id,
      full_name: full_name.trim(),
      university: university.trim(),
      contact: contact.trim(),
      motivation: clean(body.motivation, 2000),
      consent: true,
      status: "pending",
      created_at: serverTimestamp(),
      decision_at: null,
      decision_title: null,
      confirmed_at: null,
      notice_sent_at: null,
      read_at: null,
    });
    transaction.set(doc(db, "eventActivity", eventId), { user_id: uid });
    transaction.update(eventRef, {
      application_count: increment(1),
    });
  });
}

function applicationsFor({ db }: Firebase, user: User) {
  const key = user.role === "organization" ? "organization_id" : "user_id";
  return getDocs(
    query(collectionGroup(db, "applicants"), where(key, "==", user.id)),
  );
}

async function dashboard(firebase: Firebase, user: User) {
  const { db } = firebase;
  const snapshots = (await applicationsFor(firebase, user)).docs;
  const eventIds = [
    ...new Set(snapshots.map((snapshot) => snapshot.data().event_id as string)),
  ];
  const events = new Map(
    await Promise.all(
      eventIds.map(
        async (id) =>
          [id, (await getDoc(doc(db, "events", id))).data()] as const,
      ),
    ),
  );
  const applications = snapshots
    .flatMap((snapshot) => {
      const data = snapshot.data();
      const event = events.get(data.event_id);
      if (!event || event.deleting) return [];
      return [
        {
          ...data,
          id: `${data.event_id}~${snapshot.id}`,
          title: event.title,
          starts_at: iso(event.starts_at),
          location: event.location,
          image: event.image,
          hours: event.hours,
          created_at: iso(data.created_at),
          decision_at: optionalIso(data.decision_at),
          confirmed_at: optionalIso(data.confirmed_at),
          notice_sent_at: optionalIso(data.notice_sent_at),
        } as Application,
      ];
    })
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  return { applications };
}

type ApplicationAction = "decision" | "confirm" | "notice";
async function updateApplication(
  { db }: Firebase,
  user: User,
  id: string,
  action: ApplicationAction,
  body: Input,
) {
  const [eventId, uid] = id.split("~");
  const eventRef = doc(db, "events", eventId);
  const appRef = doc(eventRef, "applicants", uid);
  await runTransaction(db, async (transaction) => {
    const [eventSnapshot, appSnapshot] = await Promise.all([
      transaction.get(eventRef),
      transaction.get(appRef),
    ]);
    const event = eventSnapshot.data();
    const application = appSnapshot.data();
    if (!event || event.deleting || !application)
      throw Error("Заявка не найдена.");
    if (action === "confirm") {
      if (uid !== user.id) throw Error("Нет доступа к заявке.");
      if (application.status !== "accepted")
        throw Error("Подтвердить можно только одобренную заявку.");
      if (event.starts_at.toMillis() <= Date.now())
        throw Error("Событие уже началось.");
      transaction.update(appRef, {
        status: "confirmed",
        confirmed_at: serverTimestamp(),
      });
      return;
    }

    if (event.organization_id !== user.id) throw Error("Нет доступа к заявке.");
    if (action === "notice") {
      if (application.status === "pending")
        throw Error("Сначала примите решение.");
      if (!application.notice_sent_at)
        transaction.update(appRef, { notice_sent_at: serverTimestamp() });
      return;
    }

    const { status } = body;
    if (status !== "accepted" && status !== "declined")
      throw Error("Некорректный статус.");
    if (application.status !== "pending")
      throw Error("Решение по этой заявке уже принято.");
    if (status === "accepted") {
      if (event.occupied >= event.capacity)
        throw Error(
          "Лимит участников достигнут. Увеличьте число мест или отклоните заявку. Уведомление не отправлено.",
        );
      transaction.set(doc(db, "eventActivity", eventId), { user_id: uid });
      transaction.update(eventRef, { occupied: increment(1) });
    }
    transaction.update(appRef, {
      status,
      decision_title: event.title,
      decision_at: serverTimestamp(),
    });
  });
}

function notification(snapshot: QueryDocumentSnapshot) {
  const data = snapshot.data();
  if (!data.decision_at || !data.decision_title) return [];
  const title = data.decision_title;
  const message =
    data.status === "declined"
      ? `Ваша заявка на «${title}» отклонена. Спасибо за желание помочь — другие проекты ждут вас в каталоге.`
      : `Ваша заявка на «${title}» одобрена! Подтвердите участие в личном кабинете.`;
  return [
    {
      id: `${data.event_id}~${snapshot.id}`,
      message,
      created_at: iso(data.decision_at),
      read_at: optionalIso(data.read_at),
    },
  ];
}

type Notification = {
  id: string;
  message: string;
  created_at: string;
  read_at: string | null;
};

// Organizers are notified about new applications and confirmed participation.
// One read marker per application covers both: a notice is unread when it is
// newer than the marker.
function organizerNotifications(
  snapshot: QueryDocumentSnapshot,
  titles: Map<string, string>,
): Notification[] {
  const data = snapshot.data();
  const title = titles.get(data.event_id);
  if (!title || !data.created_at) return [];
  const readAt = data.org_read_at ? Date.parse(iso(data.org_read_at)) : 0;
  const notice = (kind: string, at: Timestamp, message: string) => {
    const created_at = iso(at);
    return {
      id: `${data.event_id}~${snapshot.id}~${kind}`,
      message,
      created_at,
      read_at:
        readAt && readAt >= Date.parse(created_at)
          ? iso(data.org_read_at)
          : null,
    };
  };
  const result = [
    notice(
      "applied",
      data.created_at,
      `Новая заявка на «${title}». Волонтёр: ${data.full_name}.`,
    ),
  ];
  if (data.status === "confirmed" && data.confirmed_at)
    result.push(
      notice(
        "confirmed",
        data.confirmed_at,
        `Участие в «${title}» подтверждено. Волонтёр: ${data.full_name}.`,
      ),
    );
  return result;
}

async function eventTitles(
  { db }: Firebase,
  snapshots: QueryDocumentSnapshot[],
) {
  const ids = [...new Set(snapshots.map((s) => s.data().event_id as string))];
  const titles = new Map<string, string>();
  await Promise.all(
    ids.map(async (id) => {
      const event = await getDoc(doc(db, "events", id));
      if (event.exists()) titles.set(id, event.data().title);
    }),
  );
  return titles;
}

async function markRead(
  firebase: Firebase,
  snapshots: QueryDocumentSnapshot[],
  field: "read_at" | "org_read_at",
) {
  for (let index = 0; index < snapshots.length; index += 200) {
    await runTransaction(firebase.db, async (transaction) => {
      const pending = await Promise.all(
        snapshots
          .slice(index, index + 200)
          .map(({ ref }) => transaction.get(ref)),
      );
      for (const snapshot of pending) {
        // Volunteers mark a decision read once; organizers move their marker.
        if (
          snapshot.exists() &&
          (field === "org_read_at" || !snapshot.data().read_at)
        )
          transaction.update(snapshot.ref, { [field]: serverTimestamp() });
      }
    });
  }
}

async function notifications(firebase: Firebase, user: User, read: boolean) {
  const snapshots = (await applicationsFor(firebase, user)).docs;
  if (user.role === "organization") {
    const titles = await eventTitles(firebase, snapshots);
    const list = snapshots.map((snapshot) => ({
      snapshot,
      notices: organizerNotifications(snapshot, titles),
    }));
    if (read) {
      await markRead(
        firebase,
        list
          .filter(({ notices }) => notices.some((n) => !n.read_at))
          .map(({ snapshot }) => snapshot),
        "org_read_at",
      );
      return { ok: true };
    }
    return {
      notifications: list
        .flatMap(({ notices }) => notices)
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)),
    };
  }
  if (!read)
    return {
      notifications: snapshots
        .flatMap(notification)
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)),
    };
  await markRead(
    firebase,
    snapshots.filter(
      (snapshot) => snapshot.data().decision_title && !snapshot.data().read_at,
    ),
    "read_at",
  );
  return { ok: true };
}

// Keep the profile as a deletion lock until all related documents are gone.
// Each cleanup step is repeatable after a lost connection or a closed tab.
async function deleteAccount(firebase: Firebase, body: Input) {
  const { auth, db } = firebase;
  const account = auth.currentUser;
  if (!account || !account.email) throw Error(signInRequired);
  if (typeof body.password === "string" && body.password) {
    await reauthenticateWithCredential(
      account,
      EmailAuthProvider.credential(account.email, body.password),
    );
  }
  const token = await account.getIdTokenResult();
  if (Date.now() - Date.parse(token.authTime) > 240000) {
    throw Object.assign(Error("Для удаления аккаунта подтвердите пароль."), {
      code: "auth/requires-recent-login",
    });
  }

  const profileRef = doc(db, "profiles", account.uid);
  if ((await getDoc(profileRef)).exists()) {
    await updateDoc(profileRef, { deleting: true });
  }
  try {
    localStorage.setItem("komek-deleting-account", account.uid);
  } catch {
    /* Cleanup can continue without browser storage. */
  }

  // An organization owns these applications. Its deletion lock stops new
  // applications and decisions while they are removed in bounded batches.
  const ownedApplications = query(
    collectionGroup(db, "applicants"),
    where("organization_id", "==", account.uid),
    limit(100),
  );
  let owned = await getDocs(ownedApplications);
  while (!owned.empty) {
    const batch = writeBatch(db);
    owned.docs.forEach(({ ref }) => batch.delete(ref));
    await batch.commit();
    owned = await getDocs(ownedApplications);
  }

  const ownApplications = query(
    collectionGroup(db, "applicants"),
    where("user_id", "==", account.uid),
    limit(100),
  );
  let applications = await getDocs(ownApplications);
  while (!applications.empty) {
    for (const snapshot of applications.docs) {
      await runTransaction(db, async (transaction) => {
        const eventRef = snapshot.ref.parent.parent!;
        const [application, event] = await Promise.all([
          transaction.get(snapshot.ref),
          transaction.get(eventRef),
        ]);
        if (!application.exists()) return;
        if (event.exists()) {
          const occupied = ["accepted", "confirmed"].includes(
            application.data().status,
          )
            ? 1
            : 0;
          transaction.update(eventRef, {
            application_count: increment(-1),
            occupied: increment(-occupied),
          });
        }
        transaction.delete(snapshot.ref);
      });
    }
    applications = await getDocs(ownApplications);
  }

  // Remove public projects only after their private subcollections are empty.
  const ownEvents = query(
    collection(db, "events"),
    where("organization_id", "==", account.uid),
    limit(100),
  );
  let events = await getDocs(ownEvents);
  while (!events.empty) {
    const batch = writeBatch(db);
    for (const event of events.docs) {
      batch.delete(doc(db, "eventActivity", event.id));
      batch.delete(event.ref);
    }
    await batch.commit();
    events = await getDocs(ownEvents);
  }
  const ownActivity = query(
    collection(db, "eventActivity"),
    where("user_id", "==", account.uid),
    limit(100),
  );
  let activity = await getDocs(ownActivity);
  while (!activity.empty) {
    const batch = writeBatch(db);
    activity.docs.forEach(({ ref }) => batch.delete(ref));
    await batch.commit();
    activity = await getDocs(ownActivity);
  }

  const batch = writeBatch(db);
  batch.delete(doc(db, "organizations", account.uid));
  batch.delete(profileRef);
  await batch.commit();
  // The route also works without a profile, so a failed Auth request can be
  // retried in the same signed-in session after Firestore cleanup has finished.
  await deleteUser(account);
  try {
    localStorage.removeItem("komek-deleting-account");
  } catch {
    /* Cleanup has already finished. */
  }
  return { ok: true };
}

async function signedIn(firebase: Firebase) {
  const { currentUser } = firebase.auth;
  if (!currentUser) throw Error(signInRequired);
  const user = await getProfile(firebase, currentUser);
  if (!user) throw Error(signInRequired);
  return { ...user, id: currentUser.uid };
}

function requireRole(user: User, role: User["role"]) {
  if (user.role !== role)
    throw Error("Это действие недоступно для вашей роли.");
}

export async function firebaseRequest(
  path: string,
  method: string,
  input?: unknown,
) {
  const firebase = await services();
  const { auth, db } = firebase;
  const body = (input ?? {}) as Input;
  try {
    if (path === "/auth/register" && method === "POST")
      return await register(firebase, body);
    if (path === "/auth/login" && method === "POST")
      return await login(firebase, body);
    if (path === "/auth/logout" && method === "POST") {
      await signOut(auth);
      return { ok: true };
    }
    if (path === "/auth/me" && method === "GET")
      return {
        user: auth.currentUser
          ? await getProfile(firebase, auth.currentUser)
          : null,
      };
    if (path === "/events" && method === "GET")
      return { events: await readEvents(firebase) };

    if (path === "/profile" && method === "DELETE")
      return await deleteAccount(firebase, body);

    const user = await signedIn(firebase);
    const [, section, id, action] = path.split("/");
    if (path === "/profile" && method === "PATCH") {
      const name = nameInput(body.name, "Укажите имя (2–100 символов).");
      return {
        user: await saveProfile(firebase, user.id, {
          role: user.role,
          email: user.email,
          consent: true,
          name,
          university: clean(body.university, 200),
          contact: clean(body.contact, 200),
          bio: clean(body.bio, 1000),
        }),
      };
    }
    if (
      section === "events" &&
      action === "applications" &&
      method === "POST"
    ) {
      requireRole(user, "volunteer");
      await apply(firebase, id, user.id, body);
      return { ok: true };
    }
    if (section === "events" && !action) {
      requireRole(user, "organization");
      if (method === "POST" && !id) {
        await addDoc(collection(db, "events"), {
          ...eventInput(body),
          organization_id: user.id,
          created_at: serverTimestamp(),
          closed: false,
          application_count: 0,
          occupied: 0,
        });
        return { ok: true };
      }
      if (method === "PATCH" && id) {
        await editEvent(firebase, id, user.id, body);
        return { ok: true };
      }
      if (method === "DELETE" && id) {
        await deleteEvent(firebase, id, user.id);
        return { ok: true };
      }
    }
    if (
      section === "applications" &&
      ((action === "decision" && method === "PATCH") ||
        ((action === "confirm" || action === "notice") && method === "POST"))
    ) {
      requireRole(user, action === "confirm" ? "volunteer" : "organization");
      await updateApplication(firebase, user, id, action, body);
      return { ok: true };
    }
    if (path === "/dashboard" && method === "GET")
      return await dashboard(firebase, user);
    // "/notifications/read" splits into section "notifications" and id "read".
    if (section === "notifications" && !action) {
      if (method === "GET" && !id)
        return await notifications(firebase, user, false);
      if (method === "POST" && id === "read")
        return await notifications(firebase, user, true);
    }
    throw Error("Маршрут не найден.");
  } catch (error) {
    if (!(error instanceof FirebaseError)) throw error;
    if (authCode(error, "requires-recent-login")) {
      throw Object.assign(Error("Для удаления аккаунта подтвердите пароль."), {
        code: error.code,
      });
    }
    if (
      [
        "invalid-credential",
        "invalid-email",
        "wrong-password",
        "user-not-found",
        "user-disabled",
      ].some((code) => authCode(error, code))
    )
      throw Error(wrongCredentials);
    if (authCode(error, "too-many-requests"))
      throw Error("Слишком много попыток. Попробуйте через 10 минут.");
    if (authCode(error, "email-already-in-use")) throw Error(duplicateEmail);
    if (
      error.code === "unavailable" ||
      authCode(error, "network-request-failed")
    )
      throw Error(connectionError);
    throw Error("Не удалось выполнить запрос. Попробуйте ещё раз.");
  }
}

export async function downloadRoster(eventId: string, language: Language) {
  const firebase = await services();
  const user = await signedIn(firebase);
  requireRole(user, "organization");
  const event = await getDoc(doc(firebase.db, "events", eventId));
  if (event.data()?.organization_id !== user.id)
    throw Error("У вас нет доступа к этому событию.");
  const snapshots = await getDocs(collection(event.ref, "applicants"));
  const rows = snapshots.docs
    .map((snapshot) => snapshot.data())
    .filter((application) => application.status === "confirmed")
    .sort((a, b) => a.full_name.localeCompare(b.full_name))
    .map((a) => [
      a.full_name,
      a.contact,
      a.university,
      optionalIso(a.confirmed_at),
    ]);
  const headings = ["Имя", "Контакт", "Университет", "Подтверждение"].map(
    (label) => translate(language, label),
  );
  const cell = (value: unknown) =>
    '"' +
    String(value ?? "")
      .replace(/^(?:\s*[=+@\-]|[\t\r\n])/, "'$&")
      .replaceAll('"', '""') +
    '"';
  const csv =
    "\uFEFF" +
    [headings, ...rows].map((row) => row.map(cell).join(",")).join("\r\n");
  const url = URL.createObjectURL(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `komek-roster-${eventId}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
