// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026-present the Unsloth AI Inc. team. All rights reserved. See /studio/LICENSE.AGPL-3.0

import { createRoute, lazyRouteComponent, redirect } from "@tanstack/react-router";
import { requireAuth } from "../auth-guards";
import { Route as rootRoute } from "./__root";

export const Route = createRoute({
  getParentRoute: () => rootRoute,
  path: "/code",
  staticData: { titleKey: "routes.coding" },
  beforeLoad: () => requireAuth(),
  component: lazyRouteComponent(
    () => import("@/features/coding/coding-page"),
    "CodingPage",
  ),
});

/** The old address: links and bookmarks to `/coding` land on Code with their chat. */
export const LegacyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/coding",
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/code", search, replace: true });
  },
});
