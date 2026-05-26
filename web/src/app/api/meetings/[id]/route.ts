import { NextResponse } from "next/server";
import { getDb } from "@/server/db";
import { requireUser } from "@/server/http";

export async function POST(
  req: Request,
  ctx: { params: { id: string } | Promise<{ id: string }> }
) {
  try {
    const user = requireUser(req as any);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = await req.json();
    const { action } = body; // "like" or "unlike"

    if (!action || !["like", "unlike"].includes(action)) {
      return NextResponse.json({ error: "Action must be 'like' or 'unlike'" }, { status: 400 });
    }

    const db = getDb();
    const resolvedParams = await Promise.resolve(ctx.params);
    const meetingId = resolvedParams?.id || new URL(req.url).pathname.split("/").pop() || "";
    if (!meetingId) {
      return NextResponse.json({ error: "Meeting ID is required" }, { status: 400 });
    }

    // Get current meeting
    const meeting = db.prepare(`SELECT liked_by FROM meetings WHERE id = ?`).get(meetingId) as any;
    if (!meeting) {
      return NextResponse.json({ error: "Meeting not found" }, { status: 404 });
    }

    let likedBy: number[] = [];
    try {
      likedBy = JSON.parse(meeting.liked_by || "[]");
    } catch {
      likedBy = [];
    }

    // Update the liked_by array
    if (action === "like") {
      if (!likedBy.includes(user.id)) {
        likedBy.push(user.id);
      }
    } else {
      likedBy = likedBy.filter((id: number) => id !== user.id);
    }

    // Update database
    db.prepare(`UPDATE meetings SET liked_by = ? WHERE id = ?`).run(
      JSON.stringify(likedBy),
      meetingId
    );

    return NextResponse.json({
      success: true,
      likedBy,
      likeCount: likedBy.length,
      isLiked: likedBy.includes(user.id),
    });
  } catch (error) {
    console.error("POST /api/meetings/[id] error:", error);
    return NextResponse.json({ error: "Failed to update meeting like status" }, { status: 500 });
  }
}
