// Reads the signed-in user from the session cookie. Server components and
// route handlers only (it uses next/headers); the token logic is in lib/auth.ts.

import { cookies } from "next/headers";
import { SESSION_COOKIE, userIdFromSession } from "./auth";
import { getStore } from "./db";
import type { User } from "./types";

/** The signed-in user's id, without touching the database. */
export async function currentUserId(): Promise<string | null> {
  return userIdFromSession((await cookies()).get(SESSION_COOKIE)?.value);
}

/** The signed-in user, or null when there is no valid session or the user is gone. */
export async function currentUser(): Promise<User | null> {
  const id = await currentUserId();
  if (!id) return null;
  try {
    return await getStore().getUser(id);
  } catch (error) {
    console.error("[session] user load failed:", error instanceof Error ? error.message : error);
    return null;
  }
}
