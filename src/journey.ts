export type JourneyPoint = [number, number];
export type JourneyEvent = {
  id: string;
  pressedAt: string;
  localTime: string;
  localDate?: string;
  place: string;
  point: JourneyPoint;
  route: JourneyPoint[];
  story: string;
  title: string;
  titleEn?: string;
  storyEn?: string;
  imageRevision?: string;
  meal?: {
    name: string;
    ingredients: string[];
    steps: string[];
  };
};
export type JourneyPress = { id: string; eventId: string; pressedAt: string; timeZone?: string; countryCode?: string };
export type Journey = {
  record: import("./types").NotionRecord | null;
  events: JourneyEvent[];
  presses: JourneyPress[];
  event?: JourneyEvent;
  pending?: boolean;
};
