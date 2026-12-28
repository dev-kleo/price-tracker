import { validFolderSort } from "./product-sort.js";

export const MAX_FOLDER_DEPTH = 6;
export const MAX_FOLDERS = 100;
export const MAX_FOLDER_NAME = 40;

export const folderNameKey = (name) => String(name ?? "").trim().replace(/\s+/g, " ").toLowerCase();

export function folderTree(folders) {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const byParent = new Map();
  for (const folder of folders) {
    const parent = folder.parentId ?? null;
    if (!byParent.has(parent)) byParent.set(parent, []);
    byParent.get(parent).push(folder);
  }
  const children = (id) => byParent.get(id) ?? [];
  function path(id) {
    const ancestors = [];
    for (let folder = byId.get(id); folder; folder = byId.get(folder.parentId)) ancestors.unshift(folder);
    return ancestors;
  }
  const height = (id) => 1 + Math.max(0, ...children(id).map((child) => height(child.id)));
  return { byId, children, path, height };
}

// A missing parent represents a legacy root. Repair invalid edges in memory while preserving each folder record.
export function normalizeFolders(folders) {
  const byId = new Map(folders.map((folder) => [folder.id, { ...folder, parentId: folder.parentId ?? null }]));
  for (const folder of byId.values()) {
    if (!byId.has(folder.parentId)) folder.parentId = null;
    if (!validFolderSort(folder.sortMode)) delete folder.sortMode;
  }
  for (const folder of byId.values()) {
    const seen = new Set([folder.id]);
    for (let cursor = folder; cursor.parentId !== null; cursor = byId.get(cursor.parentId)) {
      if (seen.has(cursor.parentId)) { cursor.parentId = null; break; }
      seen.add(cursor.parentId);
    }
  }
  const { children } = folderTree([...byId.values()]);
  function limitDepth(folder, depth) {
    if (depth > MAX_FOLDER_DEPTH) { folder.parentId = null; depth = 1; }
    for (const child of children(folder.id)) limitDepth(child, depth + 1);
  }
  for (const root of children(null)) limitDepth(root, 1);
  return [...byId.values()];
}

export function uniqueFolderName(name, siblings) {
  const keys = new Set(siblings.map((folder) => folderNameKey(folder.name)));
  if (!keys.has(folderNameKey(name))) return name;
  for (let i = 2; ; i++) {
    const suffix = ` (${i})`;
    const next = name.slice(0, MAX_FOLDER_NAME - suffix.length) + suffix;
    if (!keys.has(folderNameKey(next))) return next;
  }
}

export function mergeFolderBackup(rawFolders, existing) {
  const incoming = new Map();
  for (const folder of Array.isArray(rawFolders) ? rawFolders : []) {
    if (incoming.size === MAX_FOLDERS) break;
    if (typeof folder?.id !== "string" || !folder.id || folder.id.length > 64 || incoming.has(folder.id) ||
        typeof folder.name !== "string" || !folder.name.trim() || folder.name.trim().length > MAX_FOLDER_NAME) continue;
    incoming.set(folder.id, { ...folder, name: folder.name.trim(),
      createdAt: Number.isFinite(folder.createdAt) ? folder.createdAt : Date.now() });
  }
  const { children } = folderTree(normalizeFolders([...incoming.values()]));
  const folders = new Map(existing.map((folder) => [folder.id, folder]));
  const writes = [];
  const mapped = new Map();
  const used = new Set();
  function visit(folder, parentId) {
    const siblings = [...folders.values()].filter((item) => item.parentId === parentId);
    const matches = (item) => folderNameKey(item?.name) === folderNameKey(folder.name) && !used.has(item.id);
    // Exact IDs win at the same path. A conflicting ID can be reused only through a matching path.
    const same = siblings.find((item) => item.id === folder.id && matches(item)) ?? siblings.find(matches);
    let id = same?.id ?? null;
    if (same) {
      // Keep local edits while filling in metadata that exists only in the backup.
      writes.push({ ...folder, ...same });
    } else if (folders.size < MAX_FOLDERS) {
      id = folders.has(folder.id) ? crypto.randomUUID() : folder.id;
      const item = { ...folder, id, parentId, name: uniqueFolderName(folder.name, siblings) };
      folders.set(id, item);
      writes.push(item);
    }
    mapped.set(folder.id, id);
    if (id !== null) used.add(id);
    for (const child of children(folder.id)) visit(child, id);
  }
  for (const root of children(null)) visit(root, null);
  return { folders, mapped, writes };
}

