import { NextRequest, NextResponse } from "next/server";
import { getStore } from "@/lib/retrieval/store";

/** Full notes + transcript for a single meeting (loaded on demand by the viewer). */
export function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "missing id" }, { status: 400 });

  const m = getStore().meetingById.get(id);
  if (!m) return NextResponse.json({ error: "not found" }, { status: 404 });

  return NextResponse.json({
    id: m.id,
    title: m.title,
    date: m.date,
    attendees: m.attendees,
    organizations: m.organizations,
    tags: m.tags,
    notes: m.notes,
    transcript: m.transcript ?? null,
  });
}
