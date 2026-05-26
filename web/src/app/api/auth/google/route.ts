import { randomBytes } from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import { initDb, getDb } from "@/server/db";
import { cookieName, hashPassword, signToken } from "@/server/auth";
import { logActivity, ACTIONS } from "@/lib/activity";
import { verifyFirebaseIdToken } from "@/server/verify-firebase-token";

export async function POST(req: NextRequest) {
  try {
    initDb();
    const body = (await req.json().catch(() => null)) as { idToken?: unknown } | null;
    const idToken = String(body?.idToken ?? "").trim();
    if (!idToken) {
      return NextResponse.json({ error: "Missing Google sign-in token" }, { status: 400 });
    }

    const googleUser = await verifyFirebaseIdToken(idToken);
    const db = getDb();
    const now = Date.now();

    let row = db
      .prepare("select id, email, role, department, status from users where email = ?")
      .get(googleUser.email) as
      | { id: number; email: string; role: "admin" | "manager" | "user"; department: string; status: string }
      | undefined;

    if (!row) {
      const passwordHash = await hashPassword(`oauth-google:${randomBytes(32).toString("hex")}`);
      const r = db
        .prepare(
          "insert into users (email, password_hash, role, department, status, name, avatar_url, created_at, updated_at) values (?, ?, 'user', 'other', 'approved', ?, ?, ?, ?)",
        )
        .run(
          googleUser.email,
          passwordHash,
          googleUser.displayName,
          googleUser.photoUrl,
          now,
          now,
        );

      row = {
        id: Number(r.lastInsertRowid),
        email: googleUser.email,
        role: "user",
        department: "other",
        status: "approved",
      };

      logActivity({
        actor_id: row.id,
        actor_name: googleUser.displayName || row.email.split("@")[0],
        actor_role: row.role,
        action: ACTIONS.USER_CREATED,
        entity_type: "user",
        entity_id: row.id,
        entity_title: row.email,
        meta: { provider: "google" },
        route_path: "/login",
      });
    } else if (googleUser.displayName || googleUser.photoUrl) {
      try {
        db.prepare(
          "update users set name = coalesce(?, name), avatar_url = coalesce(?, avatar_url), updated_at = ? where id = ?",
        ).run(googleUser.displayName, googleUser.photoUrl, now, row.id);
      } catch {
        // optional profile columns
      }
    }

    const status = row.status ?? "approved";
    if (status === "pending") {
      return NextResponse.json(
        {
          error: "Your account is pending admin approval. Please wait for an admin to approve your registration.",
          pending: true,
        },
        { status: 403 },
      );
    }
    if (status === "rejected") {
      return NextResponse.json(
        {
          error: "Your registration has been rejected. Please contact an administrator.",
          rejected: true,
        },
        { status: 403 },
      );
    }

    const user = { id: row.id, email: row.email, role: row.role, department: row.department };
    const token = signToken(user);

    try {
      db.prepare("update users set last_login_at = ?, last_seen_at = ?, updated_at = ? where id = ?").run(
        now,
        now,
        now,
        row.id,
      );
    } catch {
      // ignore
    }

    logActivity({
      actor_id: user.id,
      actor_name: user.email.split("@")[0],
      actor_role: user.role,
      action: ACTIONS.LOGIN,
      entity_type: "user",
      entity_id: user.id,
      entity_title: user.email,
      meta: { provider: "google" },
      route_path: "/login",
    });

    const res = NextResponse.json({ user, token });
    res.cookies.set(cookieName(), token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });
    return res;
  } catch (err) {
    console.error("Google auth failed:", err);
    const message = err instanceof Error ? err.message : "Google sign-in failed";
    return NextResponse.json({ error: message }, { status: 401 });
  }
}
