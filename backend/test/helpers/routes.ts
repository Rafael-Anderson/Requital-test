import type { INestApplication } from '@nestjs/common';
import { RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { MetadataScanner, ModulesContainer } from '@nestjs/core';
import {
  RIDER_ROUTE_KEY,
  ROLES_KEY,
} from '../../src/auth/decorators/roles.decorator';
import { IS_PUBLIC_KEY } from '../../src/auth/decorators/public.decorator';
import { PlatformAdminGuard } from '../../src/platform-auth/guards/platform-admin.guard';
import type { UserRole } from '../../src/common/tenant-context';

export interface RouteInfo {
  key: string; // "GET /orders/:id"
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  path: string;
  isPublic: boolean;
  platform: boolean;
  roles: UserRole[] | undefined;
  riderRoute: boolean;
}

const list = (v: unknown): string[] =>
  Array.isArray(v) ? (v as string[]) : [v as string];

// Every route Nest registered, read from the running app, so a new controller
// is covered the day it is added.
export function allRoutes(app: INestApplication): RouteInfo[] {
  const scanner = new MetadataScanner();
  const out = new Map<string, RouteInfo>();
  for (const module of app.get(ModulesContainer).values()) {
    for (const { metatype, instance } of module.controllers.values()) {
      if (!metatype || !instance) continue;
      const proto = Object.getPrototypeOf(instance) as object;
      for (const name of scanner.getAllMethodNames(proto)) {
        const handler = (proto as Record<string, object>)[name];
        const sub = Reflect.getMetadata(PATH_METADATA, handler) as unknown;
        if (sub === undefined) continue;
        const verb = RequestMethod[
          Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod
        ] as string;
        const meta = <T>(key: string) =>
          (Reflect.getMetadata(key, handler) ??
            Reflect.getMetadata(key, metatype)) as T | undefined;
        const guards = [
          ...((Reflect.getMetadata(GUARDS_METADATA, metatype) as unknown[]) ??
            []),
          ...((Reflect.getMetadata(GUARDS_METADATA, handler) as unknown[]) ??
            []),
        ];
        for (const base of list(Reflect.getMetadata(PATH_METADATA, metatype))) {
          for (const tail of list(sub)) {
            const path =
              '/' + [base, tail].join('/').split('/').filter(Boolean).join('/');
            const key = `${verb} ${path}`;
            out.set(key, {
              key,
              method: verb.toLowerCase() as RouteInfo['method'],
              path,
              isPublic: meta<boolean>(IS_PUBLIC_KEY) === true,
              platform: guards.includes(PlatformAdminGuard),
              roles: meta<UserRole[]>(ROLES_KEY),
              riderRoute: meta<boolean>(RIDER_ROUTE_KEY) === true,
            });
          }
        }
      }
    }
  }
  return [...out.values()];
}
