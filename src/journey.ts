export type JourneyPoint = [number, number];
export type JourneyEvent = {
  id: string;
  pressedAt: string;
  localTime: string;
  place: string;
  point: JourneyPoint;
  route: JourneyPoint[];
  story: string;
  title: string;
  titleEn?: string;
  storyEn?: string;
  meal?: {
    name: string;
    ingredients: string[];
    steps: string[];
  };
};
export type JourneyPress = { id: string; eventId: string; pressedAt: string };
export type Journey = {
  timeZone?: string;
  record: import("./types").NotionRecord | null;
  events: JourneyEvent[];
  presses: JourneyPress[];
  event?: JourneyEvent;
  pending?: boolean;
};
