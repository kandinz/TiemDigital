interface Env {
  HUB: Fetcher;
}

/** Tài khoản và thanh toán dùng chung với TiemDigitalFlow; code nằm ở `apps/hub` của repo TiemDigitalFlow. */
export const onRequest: PagesFunction<Env> = ({ request, env }) => env.HUB.fetch(request);
