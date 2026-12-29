// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

import { createRoute, lazyRouteComponent, Navigate, redirect } from "@tanstack/react-router";
import { useCodingAccess } from "@/features/auth/coding-access";
import { requireAuth } from "../auth-guards";
import { Route as rootRoute } from "./__root";

const CodingEntry = lazyRouteComponent(
  () => import("@/features/coding/coding-entry"),
  "CodingEntry",
);

function CodingRoute() {
  const enabled = useCodingAccess((s) => s.enabled);
  if (enabled === null) return null;
  return enabled ? <CodingEntry /> : <Navigate to="/chat" replace />;
}

export const Route = createRoute({
  getParentRoute: () => rootRoute,
  path: "/code",
  staticData: { titleKey: "routes.coding" },
  beforeLoad: () => requireAuth(),
  component: CodingRoute,
});

/** The old address: links and bookmarks to `/coding` land on Code with their chat. */
export const LegacyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/coding",
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/code", search, replace: true });
  },
});
