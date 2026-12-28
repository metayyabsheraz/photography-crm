import { NextResponse } from "next/server";
import {
  listStudios,
  createStudio,
  updateStudio,
  archiveStudio,
  newStudioId,
} from "@/services/studio-service";

/**
 * Studio administration (add / configure / archive / restore without
 * developer help). All writes go through studio-service, which keeps the
 * finance store's chart of accounts in sync — a new studio gets its own
 * accounts the moment it is created, so it can never post into a blank
 * chart later.
 */

export async function GET() {
  const studios = listStudios(true);
  return NextResponse.json({ studios });
}

export async function POST(req: Request) {
  const body = (await req.json()) as {
    name: string;
    color?: string;
    isMine?: boolean;
    profile?: Record<string, string>;
  };
  const name = body.name?.trim();
  if (!name) return NextResponse.json({ error: "A studio needs a name." }, { status: 400 });
  const id = newStudioId(name);
  createStudio({ id, name, color: body.color, isMine: body.isMine, profile: body.profile });
  return NextResponse.json({ id, name }, { status: 201 });
}

export async function PATCH(req: Request) {
  const body = (await req.json()) as {
    id: string;
    name?: string;
    color?: string;
    isMine?: boolean;
    profile?: Record<string, string>;
  };
  if (!body.id) return NextResponse.json({ error: "Which studio?" }, { status: 400 });
  try {
    updateStudio(body.id, {
      name: body.name,
      color: body.color,
      isMine: body.isMine,
      profile: body.profile,
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 404 });
  }
  return NextResponse.json({ ok: true, id: body.id });
}

export async function DELETE(req: Request) {
  const body = (await req.json()) as { id: string; archive: boolean };
  if (!body.id) return NextResponse.json({ error: "Which studio?" }, { status: 400 });
  try {
    archiveStudio(body.id, body.archive !== false);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 404 });
  }
  // Archiving keeps EVERYTHING: history, ledger, documents stay intact
  // (brief: "Keep history intact"); it only leaves the active set.
  return NextResponse.json({ ok: true, archived: body.archive !== false });
}
