import { NextResponse } from "next/server";
import {
  ADMIN_CONTEXT_COOKIE,
  ADMIN_CONTEXT_PATH,
  LEGACY_ADMIN_CONTEXT_COOKIE,
  LEGACY_ADMIN_CONTEXT_PATH,
} from "@/lib/admin-context";

export async function POST(request: Request) {
  const response = NextResponse.redirect(new URL("/platform", request.url), 303);
  response.cookies.set(ADMIN_CONTEXT_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: ADMIN_CONTEXT_PATH,
    maxAge: 0,
  });
  response.cookies.set(LEGACY_ADMIN_CONTEXT_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: LEGACY_ADMIN_CONTEXT_PATH,
    maxAge: 0,
  });
  return response;
}
