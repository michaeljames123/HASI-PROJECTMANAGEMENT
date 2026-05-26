import { NextResponse, type NextRequest } from "next/server";
import path from "path";
import fs from "fs";
import { initDb, getDb } from "@/server/db";
import { requireUser } from "@/server/http";

// POST /api/meetings/[id]/attachments
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  initDb();
  const user = requireUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id: meetingId } = await params;
  if (!meetingId) return NextResponse.json({ error: "Invalid meeting id" }, { status: 400 });

  const db = getDb();
  const meeting = db
    .prepare("select id from meetings where id = ?")
    .get(meetingId) as { id: string } | undefined;
  if (!meeting) return NextResponse.json({ error: "Meeting not found" }, { status: 404 });

  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "Invalid form data" }, { status: 400 });

  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Missing file" }, { status: 400 });

  const uploadsDir = path.join(process.cwd(), ".data", "uploads");
  if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

  const buf = Buffer.from(await file.arrayBuffer());
  const safeName = String(file.name || "file").replace(/[^a-zA-Z0-9._-]/g, "_");
  const storedName = `ma_${Date.now()}_${Math.random().toString(16).slice(2)}_${safeName}`;
  const storedPath = path.join(uploadsDir, storedName);
  fs.writeFileSync(storedPath, buf);

  const now = Date.now();
  const contentType = file.type || "application/octet-stream";
  const size = buf.length;

  const inserted = db
    .prepare(
      "insert into meeting_attachments (meeting_id, uploaded_by, name, path, content_type, size, created_at) values (?, ?, ?, ?, ?, ?, ?)",
    )
    .run(meetingId, user.id, file.name || safeName, storedName, contentType, size, now);

  return NextResponse.json({
    id: Number(inserted.lastInsertRowid),
    name: file.name || safeName,
    contentType,
    size,
    createdAt: now,
  });
}

// GET /api/meetings/[id]/attachments
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  initDb();
  const user = requireUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id: meetingId } = await params;
  if (!meetingId) return NextResponse.json({ error: "Invalid meeting id" }, { status: 400 });

  const db = getDb();
  const rows = db
    .prepare(
      "select id, name, content_type, size, created_at from meeting_attachments where meeting_id = ? order by created_at asc",
    )
    .all(meetingId) as Array<{
    id: number;
    name: string;
    content_type: string;
    size: number;
    created_at: number;
  }>;

  const items = rows.map((r) => ({
    id: r.id,
    name: r.name,
    contentType: r.content_type,
    size: r.size,
    createdAt: r.created_at,
  }));

  return NextResponse.json({ items });
}
