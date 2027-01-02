// KAN-128: synthetic fixtures for the offline study prototype. Every fixture is a PLACEHOLDER, never study material.
// Truth labels, omitted-check ids and scoring keys live here, server-side only (see payload.mjs).
import fs from 'node:fs';

const DIR = new URL('./fixtures/', import.meta.url);
const ID = /^[a-z0-9-]{1,40}$/;

export function loadFixture(id) {
  if (!ID.test(id)) throw new Error(`bad fixture id ${id}`);
  const fx = JSON.parse(fs.readFileSync(new URL(`${id}.json`, DIR), 'utf8'));
  if (fx.placeholder !== true || !/PLACEHOLDER/.test(fx.notice || '')) throw new Error(`fixture ${id} is not labelled PLACEHOLDER`);
  for (const o of fx.omit_for_incomplete || []) if (!fx.checks.some(c => c.id === o)) throw new Error(`fixture ${id} omits unknown check ${o}`);
  return fx;
}
