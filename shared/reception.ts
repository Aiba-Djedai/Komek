type ReceptionEvent = {
  starts_at: string;
  deadline: string;
  occupied: number;
  capacity: number;
};

export function receptionOpeningError(event: ReceptionEvent, now = Date.now()) {
  if (Date.parse(event.starts_at) <= now) return "Событие уже началось.";
  if (Date.parse(event.deadline) <= now)
    return "Для открытия приёма укажите будущий дедлайн подачи заявок.";
  if (event.occupied >= event.capacity)
    return "Для открытия приёма увеличьте количество мест.";
  return "";
}
