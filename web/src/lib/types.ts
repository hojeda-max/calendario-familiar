export type Role = 'admin' | 'member' | 'device';
export interface Principal {
  sessionId: number;
  kind: 'user' | 'device';
  role: Role;
  userId: number | null;
  name: string;
  email: string | null;
}

export interface Settings {
  householdName: string;
  timeZone: string;
  weather: { name: string; latitude: number; longitude: number };
  syncIntervalSec: number;
  dayStart: string;
  nightStart: string;
  modules: { tasks: boolean; shopping: boolean; meals: boolean; special: boolean; routines: boolean; photos: boolean; assistant: boolean };
  showWeather: boolean;
  widgets: { countdowns: boolean; holidays: boolean; meals: boolean; tasks: boolean; routines: boolean; summary: boolean };
  frame: FrameSettings;
  stars: StarSettings;
  automations: AutomationSettings;
}

export interface StarSettings {
  weeklyGoals: Record<string, number>;
  goalBonus: number;
  speak: boolean;
}
export interface AutomationSettings {
  routinePrompt: boolean;
  morningTime: string;
  nightTime: string;
  dailySummary: boolean;
  summaryTime: string;
  summarySpeak: boolean;
  shoppingFromMenu: boolean;
  shoppingDay: number;
  shoppingTime: string;
  birthdayTasks: boolean;
  birthdayDays: number;
  overlapWarning: boolean;
}

export interface FrameSettings {
  intervalSec: number;
  order: 'random' | 'newest' | 'oldest';
  transition: 'fade' | 'zoom' | 'none';
  fit: 'cover' | 'contain';
  showClock: boolean;
  showWeather: boolean;
  showCaption: boolean;
  showNextEvent: boolean;
  albums: string[];
}

export type ColorName = 'blue' | 'pink' | 'yellow' | 'green' | 'purple' | 'orange' | 'teal' | 'red' | 'gray';
export interface Member {
  id: number;
  name: string;
  color: ColorName;
  avatar: string | null;
  sort: number;
}

export interface Calendar {
  id: number;
  summary: string;
  google_color: string | null;
  access_role: string;
  is_primary: boolean;
  enabled: boolean;
  member_id: number | null;
  only_color: string | null;
  last_synced_at: string | null;
  last_error: string | null;
  account_email: string;
}

export interface Account {
  id: number;
  email: string;
  status: 'ok' | 'reauth';
  last_error: string | null;
}

export interface Bootstrap {
  principal: Principal;
  settings: Settings;
  members: Member[];
  calendars: Calendar[];
  accounts: Account[];
  version: number;
  orgVersion?: number;
  googleConfigured: boolean;
  device?: { display: Record<string, unknown> | null; rev: number; lock?: import('./lock').LockConfig };
  photoStorage?: 'bucket' | 'database';
  ai?: boolean;
  aiStatus?: 'none' | 'unchecked' | 'ok' | 'invalid' | 'error';
  /** Audios de voz → texto (OpenAI) disponible. */
  transcribe?: boolean;
  transcribeStatus?: 'none' | 'unchecked' | 'ok' | 'invalid' | 'error';
}

export interface CalEvent {
  id: number | string; // string para eventos pendientes creados sin conexión
  calendar_id: number;
  google_id: string;
  ical_uid: string | null;
  recurring_event_id: string | null;
  summary: string;
  description: string | null;
  location: string | null;
  all_day: boolean;
  start_at: string;
  end_at: string;
  start_date: string | null;
  end_date: string | null;
  original_start: string | null;
  etag: string | null;
  html_link: string | null;
  editable: boolean;
  reminders: { useDefault?: boolean; overrides?: { method: string; minutes: number }[] } | null;
  series_recurrence: string[] | null;
  pending?: 'create' | 'update' | 'delete';
}

/** Evento listo para mostrar: puede agrupar copias del mismo evento en varios calendarios. */
export interface ViewEvent extends CalEvent {
  memberIds: number[];
  calendarIds: number[];
  startDay: string;
  endDay: string; // inclusivo
  startMin: number; // minutos desde medianoche (en startDay)
  endMin: number; // minutos desde medianoche (en endDay)
}

export interface EventInput {
  clientId?: string;
  calendarId: number;
  summary: string;
  allDay: boolean;
  startDate: string;
  endDate: string;
  startTime?: string;
  endTime?: string;
  location: string;
  description: string;
  recurrence: 'none' | 'daily' | 'weekly' | 'weekdays' | 'monthly' | 'yearly' | 'keep';
  reminder: 'default' | 'none' | number;
}

export interface Weather {
  unavailable?: boolean;
  current?: { temperature: number; apparent: number; code: number; isDay: boolean; humidity?: number; wind?: number; precipitation?: number };
  hourly?: { time: string; temp: number; precip: number; code: number; isDay: boolean }[];
  daily?: { date: string; code: number; max: number; min: number; precip: number; sunrise?: string; sunset?: string; uv?: number }[];
  fetchedAt?: string;
}

// ---------- Etapa 2 ----------
export type Repeat = 'none' | 'daily' | 'weekdays' | 'weekly' | 'biweekly' | 'monthly';
export interface Task {
  id: string;
  title: string;
  description: string;
  icon: string | null;
  member_id: number | null;
  due_date: string | null;
  priority: 0 | 1 | 2;
  repeat: Repeat;
  status: 'open' | 'done';
  completed_at: string | null;
  updated_at?: string;
  stars?: number;
}
export interface TaskLog {
  id: number | string;
  task_id: string | null;
  title: string;
  icon: string | null;
  member_id: number | null;
  due_date: string | null;
  done_at: string;
  done_by: string | null;
  stars?: number;
}
export interface TasksData {
  tasks: Task[];
  log: TaskLog[];
}

export interface ShoppingList {
  id: string;
  name: string;
  icon: string | null;
  sort: number;
}
export interface ShoppingItem {
  id: string;
  list_id: string;
  name: string;
  qty: string;
  category: string;
  checked: boolean;
  checked_at: string | null;
  created_at: string;
}
export interface CatalogItem {
  key: string;
  name: string;
  category: string;
  uses: number;
}
export interface ShoppingData {
  lists: ShoppingList[];
  items: ShoppingItem[];
  catalog: CatalogItem[];
}

export type MealSlot = 'desayuno' | 'almuerzo' | 'merienda' | 'cena';
export interface PlannedMeal {
  day: string;
  slot: MealSlot;
  text: string;
  meal_id: string | null;
}
export interface SavedMeal {
  id: string;
  name: string;
  emoji: string | null;
  slots: MealSlot[];
  ingredients: string[];
  uses: number;
}
export interface MealsData {
  plan: PlannedMeal[];
  saved: SavedMeal[];
}

export type SpecialKind = 'birthday' | 'anniversary' | 'trip' | 'vacation' | 'holiday' | 'event' | 'other';
export interface SpecialDate {
  id: string;
  title: string;
  kind: SpecialKind;
  date: string;
  end_date: string | null;
  yearly: boolean;
  member_id: number | null;
  emoji: string | null;
  countdown: boolean;
}
export interface SpecialData {
  items: SpecialDate[];
  holidays: { title: string; date: string }[];
}

// ---------- Etapa 3 ----------
export interface PhotoAlbum {
  id: string;
  name: string;
  sort: number;
}
export interface Photo {
  id: string;
  album_id: string | null;
  width: number;
  height: number;
  caption: string;
  in_frame: boolean;
  taken_at: string | null;
  uploaded_by: string | null;
  created_at: string;
  demoSrc?: string; // solo en el modo demostración
}
export interface PhotosData {
  albums: PhotoAlbum[];
  photos: Photo[];
}

// ---------- Etapa 4 ----------
export type RoutinePeriod = 'morning' | 'afternoon' | 'night' | 'any';
export interface Routine {
  id: string;
  member_id: number | null;
  title: string;
  icon: string | null;
  period: RoutinePeriod;
  days: number[]; // 1 = lunes … 7 = domingo
  bonus: number;
  sort: number;
  active: boolean;
}
export interface RoutineStep {
  id: string;
  routine_id: string;
  title: string;
  icon: string | null;
  stars: number;
  sort: number;
}
export interface RoutineCheck {
  step_id: string;
  routine_id: string;
  day: string;
  done_at: string;
  done_by: string | null;
}
export interface StarEntry {
  id: number | string;
  member_id: number;
  delta: number;
  reason: string;
  icon: string | null;
  source: 'step' | 'routine' | 'task' | 'goal' | 'manual' | 'reward';
  day: string;
  created_at: string;
  created_by: string | null;
}
export interface Reward {
  id: string;
  member_id: number | null;
  title: string;
  icon: string | null;
  cost: number;
  sort: number;
  active: boolean;
}
export interface RoutinesData {
  today: string;
  routines: Routine[];
  steps: RoutineStep[];
  checks: RoutineCheck[];
  stars: { member_id: number; balance: number; week: number }[];
  log: StarEntry[];
  rewards: Reward[];
}
