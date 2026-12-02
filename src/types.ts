
export type RecordId = number | string;

export type User = {
  id: RecordId;
  role: "volunteer" | "organization";
  name: string;
  email: string;
  university: string;
  contact: string;
  bio: string;
};
export type Event = {
  id: RecordId;
  organization_id: RecordId;
  organization: string;
  title: string;
  description: string;
  category: string;
  city: string;
  location: string;
  starts_at: string;
  deadline: string;
  hours: number;
  capacity: number;
  occupied: number;
  application_count: number;
  image: string;
  requirements: string;
  closed: number;
  created_at?: string;
};
export type Application = {
  id: RecordId;
  event_id: RecordId;
  user_id: RecordId;
  full_name: string;
  university: string;
  contact: string;
  motivation: string;
  status: string;
  created_at: string;
  decision_at: string | null;
  confirmed_at: string | null;
  notice_sent_at: string | null;
  completed_at?: string | null;
  title: string;
  starts_at: string;
  location?: string;
  image?: string;
  hours?: number;
};
