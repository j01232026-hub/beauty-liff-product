import { NextResponse } from "next/server";
import {
  ADMIN_CONTEXT_COOKIE,
  ADMIN_CONTEXT_PATH,
  LEGACY_ADMIN_CONTEXT_COOKIE,
  LEGACY_ADMIN_CONTEXT_PATH,
} from "@/lib/admin-context";
import { ADMIN_SESSION_COOKIE } from "@/lib/admin-session";
import { ADMIN_SHELL_COOKIE, ADMIN_SHELL_PATH } from "@/lib/admin-shell-cookie";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const nextParam = url.searchParams.get("next");
  const next = nextParam === "/admin/login" ? "/admin/login" : "/";
  const response = new NextResponse(null, {
    status: 303,
    headers: {
      Location: next,
      "Cache-Control": "no-store",
    },
  });
  const secure = process.env.NODE_ENV === "production";
  response.cookies.set(ADMIN_SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: 0,
  });
  response.cookies.set(ADMIN_CONTEXT_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: ADMIN_CONTEXT_PATH,
    maxAge: 0,
  });
  response.cookies.set(LEGACY_ADMIN_CONTEXT_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: LEGACY_ADMIN_CONTEXT_PATH,
    maxAge: 0,
  });
  response.cookies.set(ADMIN_SHELL_COOKIE, "", {
    httpOnly: false,
    sameSite: "lax",
    secure,
    path: ADMIN_SHELL_PATH,
    maxAge: 0,
  });
  return response;
}
