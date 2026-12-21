/**
 * Server-only entry point for @yam/domain-core.
 * Contains modules that depend on Node.js built-ins (e.g. node:crypto) and must
 * never be bundled into browser code. Import via "@yam/domain-core/server".
 */
export * from "./super-admin/license.js";
