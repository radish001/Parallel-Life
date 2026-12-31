// Wire types only: dates and database counters are strings after JSON transport.
export type Start = { request_id: string; text: string; usual_place?: string };
export type Advance = { request_id: string; expected_revision: string };
export type Person = { person_no: number; name: string; detail: string };
export type Note = {
  text: string;
  place?: { scope: 'today' | 'usual'; value: string };
  person?: Omit<Person, 'person_no'> & { person_no?: number };
  update_profile?: boolean;
};
export type Tell = Advance & Note;
export type Receipt = { revision: string; person_no?: number };
export type Entry = { seq: string; source: 'told' | 'imagined'; happened_at: string; body: string };
export type Timeline = { items: Entry[]; next_before: string | null };
export type Snapshot = {
  revision: string; through_at: string; target_at: string; needs_advance: boolean;
  profile: string; people: Person[]; place: string | null; scene: Entry | null;
};
