declare module "coffeescript/lib/coffeescript/coffeescript.js" {
  export const VERSION: string;
  export function compile(
    code: string,
    options?: { bare?: boolean; [key: string]: unknown },
  ): string;
}
