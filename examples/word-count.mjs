#!/usr/bin/env node
import { definePlugin } from "../sdk/plugin.mjs";

await definePlugin(
  (text) => `${text.trim().split(/\s+/u).length} words, ${Array.from(text).length} characters`,
);
