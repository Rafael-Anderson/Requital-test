"use client";

import { useSyncExternalStore } from "react";
import { isApp } from "./native";

const never = () => () => {};
// False on the server and for the first paint, so the page a browser gets is unchanged.
export const useIsApp = () => useSyncExternalStore(never, isApp, () => false);
