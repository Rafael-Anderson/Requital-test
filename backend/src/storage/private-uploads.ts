import { posix } from 'path';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { UserRole } from '../common/tenant-context';

// Every kind of uploaded file, and who may open it. A file sits in
// /uploads/<folder>/. A folder that is in none of these lists stays closed, and
// StorageService only accepts a listed one, so a new kind has to be decided here.

// Shown to shoppers (or fetched by a marketplace): open to everyone.
export const PUBLIC_UPLOAD_FOLDERS = [
  'products',
  'collections',
  'brands',
  'shop',
  'theme',
  'templates',
  'seo',
  'bio-links',
  'channels',
  // Photos on a quote: its customer opens them without signing in.
  'quotes',
] as const;

// Only for staff of the shop, with these roles: the same roles that may read the
// list the file belongs to. Opened through StaffFilesService, at the same address.
export const STAFF_UPLOAD_ROLES = {
  ingredients: ['admin', 'manager', 'branch', 'order_manager', 'viewer'],
  scans: ['admin', 'manager'],
} as const satisfies Record<string, readonly UserRole[]>;

// Delivery photos (delivery-proof/) are never opened by address: staff and the
// buyer read them through their own endpoints (StorageService.readProof). The same for
// supplier-bills/, complaints/ and expenses/ (StorageService.readPrivate).

export type PublicUploadFolder = (typeof PUBLIC_UPLOAD_FOLDERS)[number];
export type StaffUploadFolder = keyof typeof STAFF_UPLOAD_ROLES;
export type UploadFolder = PublicUploadFolder | StaffUploadFolder;

// The key behind an address, as the static handler would read it. Null when it
// cannot be read (a malformed escape).
export function uploadKey(rawPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  return posix.normalize(decoded.replace(/\\/g, '/')).replace(/^\/+/, '');
}

const folderOf = (key: string): string =>
  key.includes('/') ? key.slice(0, key.indexOf('/')) : '';

export function staffFolderOf(key: string): StaffUploadFolder | null {
  const folder = folderOf(key);
  return Object.hasOwn(STAFF_UPLOAD_ROLES, folder)
    ? (folder as StaffUploadFolder)
    : null;
}

export function isPrivateUploadPath(rawPath: string): boolean {
  const key = uploadKey(rawPath);
  return (
    key === null ||
    !(PUBLIC_UPLOAD_FOLDERS as readonly string[]).includes(folderOf(key))
  );
}

// Mount at '/uploads'. Files for everyone go to the static handler; the rest goes
// on to UploadsController, which asks for a sign-in.
export function publicUploads(serve: RequestHandler): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (isPrivateUploadPath(req.path)) return next();
    void serve(req, res, (err?: unknown) => {
      if (err) return next(err);
      res.status(404).end();
    });
  };
}
