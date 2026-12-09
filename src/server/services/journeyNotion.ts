import type { JourneyEvent } from "../../journey.js";
import type { NotionRecord } from "../../types.js";

const wakeDatabaseId = "312a7f1b413c8013b347fe0fa3292995";
const eventDataSourceId = "431a7f1b-413c-81e9-9085-000bffaafa25";
const normalizeId = (id: string) => id.replaceAll("-", "").toLowerCase();

export function journeyEventDataSource(databaseId: string): string | undefined {
  return process.env.NOTION_JOURNEY_DATA_SOURCE_ID?.trim()
    || (normalizeId(databaseId) === wakeDatabaseId ? eventDataSourceId : undefined);
}

function richText(value: string) {
  const characters = Array.from(value);
  return Array.from({length: Math.ceil(characters.length / 900)}, (_, index) => ({
    type: "text",
    text: {content: characters.slice(index * 900, (index + 1) * 900).join("")},
  }));
}

export async function upsertJourneyNotionEvent(
  config: {apiKey: string; dataSourceId: string},
  record: NotionRecord,
  event: JourneyEvent,
  imageUrl?: string,
  fillMissingPhotoOnly = false,
) {
  const request = async (path: string, method: "POST" | "PATCH", body: object) => {
    const result = await fetch("https://api.notion.com/v1/" + path, {
      method, signal: AbortSignal.timeout(7000),
      headers: {Authorization: "Bearer " + config.apiKey, "Notion-Version": "2025-09-03", "Content-Type": "application/json"},
      body: JSON.stringify(body),
    });
    if (!result.ok) throw new Error(`Notion journey write failed (${result.status})`);
    return result.json();
  };

  const key = normalizeId(record.id) + ":" + event.id;
  const lookup = await request(`data_sources/${encodeURIComponent(config.dataSourceId)}/query`, "POST", {
    page_size: 1,
    filter: {property: "事件 ID", rich_text: {equals: key}},
  });
  const existing = lookup.results?.[0];
  if (existing) {
    const existingPhoto = existing.properties?.["照片網址"]?.url;
    if (imageUrl && existingPhoto !== imageUrl && (!fillMissingPhotoOnly || !existingPhoto)) {
      await request(`pages/${encodeURIComponent(existing.id)}`, "PATCH", {properties: {"照片網址": {url: imageUrl}}});
      return "photo-added" as const;
    }
    return "unchanged" as const;
  }

  const place = [...new Set([event.place, record.city, record.country].filter(Boolean))].join(" · ");
  await request("pages", "POST", {
    parent: {type: "data_source_id", data_source_id: config.dataSourceId},
    properties: {
      "事件": {title: richText(event.title || event.place)},
      "甦醒紀錄": {relation: [{id: record.id}]},
      "事件 ID": {rich_text: richText(key)},
      "事件時間": {date: {start: event.pressedAt}},
      "當地時間": {rich_text: richText([event.localDate, event.localTime].filter(Boolean).join(" "))},
      "地點": {rich_text: richText(place)},
      "故事": {rich_text: richText(event.story)},
      "路線": {rich_text: richText(event.route.length > 1 ? JSON.stringify(event.route) : "")},
      ...(imageUrl ? {"照片網址": {url: imageUrl}} : {}),
    },
  });
  return "created" as const;
}
