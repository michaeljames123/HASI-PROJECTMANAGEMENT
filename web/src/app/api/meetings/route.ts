import { NextResponse, type NextRequest } from "next/server";
import { getDb, initDb } from "@/server/db";
import { requireUser } from "@/server/http";

export async function GET(req: NextRequest) {
  try {
    initDb();
    const user = requireUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const db = getDb();
    // Return all meetings for all users (admin and regular users share same meetings)
    const rows = db.prepare(
      `SELECT * FROM meetings ORDER BY starts_at ASC`
    ).all();

    const items = (rows as any[]).map((m) => {
      let likedBy: number[] = [];
      try {
        likedBy = JSON.parse(m.liked_by || "[]");
      } catch {
        likedBy = [];
      }
      return {
        id: m.id,
        title: m.title,
        startsAt: m.starts_at,
        durationMin: m.duration_min,
        location: m.location,
        agenda: m.agenda,
        attendees: m.attendees,
        project: m.project,
        projectId: m.project_id,
        reminderMin: m.reminder_min,
        done: m.done === 1,
        createdBy: m.created_by,
        createdAt: m.created_at,
        likedBy,
        isLiked: likedBy.includes(user.id),
        likeCount: likedBy.length,
      };
    });

    return NextResponse.json({ items });
  } catch (error) {
    console.error("GET /api/meetings error:", error);
    return NextResponse.json({ error: "Failed to fetch meetings" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const user = requireUser(req as any);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = await req.json();
    const {
      id,
      title,
      startsAt,
      durationMin,
      location,
      agenda,
      attendees,
      project,
      projectId,
      reminderMin,
    } = body;

    if (!title || !startsAt) {
      return NextResponse.json({ error: "Title and start time are required" }, { status: 400 });
    }

    const db = getDb();
    const now = Date.now();
    const meetingId = id || `${now}_${Math.random().toString(16).slice(2)}`;

    db.prepare(
      `INSERT INTO meetings (id, title, starts_at, duration_min, location, agenda, attendees, project, project_id, reminder_min, done, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      meetingId,
      String(title).trim(),
      Number(startsAt),
      Math.max(1, Number(durationMin) || 30),
      String(location || "Online").trim(),
      String(agenda || "").trim(),
      String(attendees || "").trim(),
      String(project || "General").trim(),
      projectId ? String(projectId) : null,
      Math.max(0, Number(reminderMin) || 15),
      0,
      user.id,
      now
    );

    return NextResponse.json({ success: true, id: meetingId });
  } catch (error) {
    console.error("POST /api/meetings error:", error);
    return NextResponse.json({ error: "Failed to create meeting" }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const user = requireUser(req as any);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = await req.json();
    const { id, done, title, startsAt, durationMin, location, agenda, attendees, project, projectId } = body;

    if (!id) {
      return NextResponse.json({ error: "Meeting ID is required" }, { status: 400 });
    }

    const db = getDb();

    if (typeof done === "boolean") {
      db.prepare(`UPDATE meetings SET done = ? WHERE id = ? AND created_by = ?`).run(
        done ? 1 : 0,
        id,
        user.id
      );
    } else {
      const fields: string[] = [];
      const values: any[] = [];

      if (title !== undefined) { fields.push("title = ?"); values.push(String(title).trim()); }
      if (startsAt !== undefined) { fields.push("starts_at = ?"); values.push(Number(startsAt)); }
      if (durationMin !== undefined) { fields.push("duration_min = ?"); values.push(Math.max(1, Number(durationMin))); }
      if (location !== undefined) { fields.push("location = ?"); values.push(String(location).trim()); }
      if (agenda !== undefined) { fields.push("agenda = ?"); values.push(String(agenda).trim()); }
      if (attendees !== undefined) { fields.push("attendees = ?"); values.push(String(attendees).trim()); }
      if (project !== undefined) { fields.push("project = ?"); values.push(String(project).trim()); }
      if (projectId !== undefined) { fields.push("project_id = ?"); values.push(projectId ? String(projectId) : null); }

      if (fields.length === 0) {
        return NextResponse.json({ error: "No fields to update" }, { status: 400 });
      }

      values.push(id, user.id);
      db.prepare(`UPDATE meetings SET ${fields.join(", ")} WHERE id = ? AND created_by = ?`).run(...values);
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("PATCH /api/meetings error:", error);
    return NextResponse.json({ error: "Failed to update meeting" }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const user = requireUser(req as any);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const url = new URL(req.url);
    const id = url.searchParams.get("id");

    if (!id) {
      return NextResponse.json({ error: "Meeting ID is required" }, { status: 400 });
    }

    const db = getDb();
    db.prepare(`DELETE FROM meetings WHERE id = ? AND created_by = ?`).run(id, user.id);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("DELETE /api/meetings error:", error);
    return NextResponse.json({ error: "Failed to delete meeting" }, { status: 500 });
  }
}
