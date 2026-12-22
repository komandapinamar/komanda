import {
  hasOpeningHours,
  WEEKDAYS,
  type OpeningHours,
  type Weekday,
} from "@/features/tenancy/domain/opening-hours";

export class OrderSchedulingError extends Error {
  readonly code = "INVALID_SCHEDULED_TIME";
  constructor(message: string) {
    super(message);
    this.name = "OrderSchedulingError";
  }
}

const WEEKDAY_BY_EN_SHORT: Record<string, Weekday> = {
  Mon: "monday",
  Tue: "tuesday",
  Wed: "wednesday",
  Thu: "thursday",
  Fri: "friday",
  Sat: "saturday",
  Sun: "sunday",
};

const WEEKDAY_LABEL_ES: Record<Weekday, string> = {
  monday: "Lun",
  tuesday: "Mar",
  wednesday: "Mié",
  thursday: "Jue",
  friday: "Vie",
  saturday: "Sáb",
  sunday: "Dom",
};

function createFormatter(timezone: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

function getZonedParts(date: Date, formatter: Intl.DateTimeFormat) {
  const parts = formatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const part of parts) {
    map[part.type] = part.value;
  }
  const weekdayShort = map.weekday ?? "Mon";
  const weekday = WEEKDAY_BY_EN_SHORT[weekdayShort] ?? "monday";
  const year = map.year ?? "2026";
  const month = map.month ?? "01";
  const day = map.day ?? "01";
  const hour = map.hour === "24" ? "00" : (map.hour ?? "00");
  const minute = map.minute ?? "00";
  return {
    weekday,
    dateKey: `${year}-${month}-${day}`,
    dayMonth: `${day}/${month}`,
    hhmm: `${hour}:${minute}`,
  };
}

function withinOpeningHours(hours: OpeningHours, weekday: Weekday, hhmm: string) {
  const index = WEEKDAYS.findIndex((day) => day.key === weekday);
  const previous = WEEKDAYS[(index + 6) % WEEKDAYS.length].key;
  // A late shift such as Friday 20:00–02:00 also covers Saturday morning.
  return (hours[weekday] ?? []).some(({ open, close }) =>
    hhmm >= open && (close < open || hhmm <= close),
  ) || (hours[previous] ?? []).some(({ open, close }) =>
    close < open && hhmm <= close,
  );
}

/** A store without configured hours is treated as always open. */
export function isOpenAt(
  date: Date,
  openingHours: OpeningHours | null | undefined,
  timezone = "America/Argentina/Buenos_Aires",
): boolean {
  if (!openingHours || !hasOpeningHours(openingHours)) return true;
  const { weekday, hhmm } = getZonedParts(date, createFormatter(timezone));
  return withinOpeningHours(openingHours, weekday, hhmm);
}

export function validateScheduledPickupTime(
  scheduledForInput: string | Date | null | undefined,
  options?: {
    now?: Date;
    openingHours?: OpeningHours | null;
    timezone?: string;
  },
): Date | null {
  if (
    scheduledForInput === null ||
    scheduledForInput === undefined ||
    (typeof scheduledForInput === "string" && scheduledForInput.trim() === "")
  ) {
    if (
      !isOpenAt(
        options?.now ?? new Date(),
        options?.openingHours,
        options?.timezone || undefined,
      )
    ) {
      throw new OrderSchedulingError(
        "El local está cerrado ahora. Programá tu retiro dentro del horario de atención.",
      );
    }
    return null;
  }

  const parsed =
    scheduledForInput instanceof Date
      ? scheduledForInput
      : new Date(scheduledForInput);

  if (Number.isNaN(parsed.getTime())) {
    throw new OrderSchedulingError("La fecha y hora programada es inválida.");
  }

  const now = options?.now ?? new Date();
  const minTimeMs = now.getTime() + 10 * 60 * 1000;
  const maxTimeMs = now.getTime() + 7 * 24 * 60 * 60 * 1000;

  if (parsed.getTime() < minTimeMs) {
    throw new OrderSchedulingError(
      "El horario programado debe ser al menos 10 minutos en el futuro.",
    );
  }

  if (parsed.getTime() > maxTimeMs) {
    throw new OrderSchedulingError(
      "Solo podés programar pedidos hasta con 7 días de anticipación.",
    );
  }

  const formatter = createFormatter(options?.timezone || "America/Argentina/Buenos_Aires");
  const { weekday, hhmm } = getZonedParts(parsed, formatter);
  const openingHours = options?.openingHours;
  if (openingHours !== undefined && openingHours !== null) {
    if (!hasOpeningHours(openingHours)) {
      throw new OrderSchedulingError(
        "El comercio no tiene rangos horarios disponibles para programar pedidos.",
      );
    }
    if (!withinOpeningHours(openingHours, weekday, hhmm)) {
      throw new OrderSchedulingError(
        "El horario elegido está fuera del horario de atención del comercio.",
      );
    }
  } else if (hhmm < "09:00" || hhmm > "23:30") {
    throw new OrderSchedulingError(
      "El horario elegido está fuera del horario de atención del comercio.",
    );
  }

  return parsed;
}

export type ScheduledDayGroup = {
  dateKey: string;
  label: string;
  slots: Array<{
    label: string;
    iso: string;
  }>;
};

export function generateScheduledDaysAndSlots(options?: {
  now?: Date;
  openingHours?: OpeningHours | null;
  timezone?: string;
  daysAhead?: number;
}): ScheduledDayGroup[] {
  const now = options?.now ?? new Date();
  const formatter = createFormatter(options?.timezone || "America/Argentina/Buenos_Aires");
  const openingHours = options?.openingHours;
  const hasExplicitOpeningHours =
    openingHours !== undefined && openingHours !== null;
  if (hasExplicitOpeningHours && !hasOpeningHours(openingHours)) {
    return [];
  }
  const hasCustomHours = Boolean(openingHours && hasOpeningHours(openingHours));
  const maxDays = options?.daysAhead ?? 7;
  const scanDays = Math.max(maxDays, 7);

  const startMs = Math.ceil((now.getTime() + 20 * 60 * 1000) / (15 * 60 * 1000)) * (15 * 60 * 1000);
  const endMs = now.getTime() + scanDays * 24 * 60 * 60 * 1000;

  const todayParts = getZonedParts(now, formatter);
  const tomorrowParts = getZonedParts(
    new Date(now.getTime() + 24 * 60 * 60 * 1000),
    formatter,
  );

  const groupsMap = new Map<string, ScheduledDayGroup>();

  for (let ms = startMs; ms <= endMs; ms += 15 * 60 * 1000) {
    const slotDate = new Date(ms);
    const parts = getZonedParts(slotDate, formatter);

    if (hasCustomHours && openingHours) {
      if (!withinOpeningHours(openingHours, parts.weekday, parts.hhmm)) continue;
    } else {
      if (parts.hhmm < "09:00" || parts.hhmm > "23:30") continue;
    }

    let group = groupsMap.get(parts.dateKey);
    if (!group) {
      if (groupsMap.size >= maxDays) continue;
      const dayLabel =
        parts.dateKey === todayParts.dateKey
          ? "Hoy"
          : parts.dateKey === tomorrowParts.dateKey
            ? "Mañana"
            : `${WEEKDAY_LABEL_ES[parts.weekday]} ${parts.dayMonth}`;
      group = {
        dateKey: parts.dateKey,
        label: dayLabel,
        slots: [],
      };
      groupsMap.set(parts.dateKey, group);
    }

    group.slots.push({
      label: parts.hhmm,
      iso: slotDate.toISOString(),
    });
  }

  return Array.from(groupsMap.values()).filter((g) => g.slots.length > 0);
}

export function formatScheduledForDisplay(
  isoOrDate: string | Date | null | undefined,
  options?: {
    now?: Date;
    timezone?: string;
  },
): string | null {
  if (!isoOrDate) return null;
  const parsed = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(parsed.getTime())) return null;

  const now = options?.now ?? new Date();
  const formatter = createFormatter(options?.timezone || "America/Argentina/Buenos_Aires");
  const target = getZonedParts(parsed, formatter);
  const today = getZonedParts(now, formatter);
  const tomorrow = getZonedParts(
    new Date(now.getTime() + 24 * 60 * 60 * 1000),
    formatter,
  );

  if (target.dateKey === today.dateKey) {
    return `Hoy ${target.hhmm}`;
  }
  if (target.dateKey === tomorrow.dateKey) {
    return `Mañana ${target.hhmm}`;
  }
  return `${WEEKDAY_LABEL_ES[target.weekday]} ${target.dayMonth} · ${target.hhmm}`;
}
