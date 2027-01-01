import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { Router } from 'express';
import { z } from 'zod';
import type { Clock } from '../../shared/clock/clock.js';
import { Errors } from '../../shared/errors/appError.js';
import type { LeaderboardStore } from './leaderboardStore.js';
import { findDistrict } from './districts.js';
import type { VoucherCipher } from './vouchers.js';

const positionSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

/** All routes except the voucher code answer with the resulting overview, so the app never needs a second request. */
export function createLeaderboardRouter(params: {
  leaderboard: LeaderboardStore;
  clock: Clock;
  auth: RequestHandler;
  limiter: RequestHandler;
  voucherCipher: VoucherCipher | null;
}): Router {
  const { leaderboard, clock, auth, limiter, voucherCipher } = params;
  const router = Router();
  const notJoined = () => Errors.conflict('LEADERBOARD_NOT_JOINED', 'Join the leaderboard first.');

  const handle =
    (action: (playerId: string, req: Request) => Promise<void>) =>
    (req: Request, res: Response, next: NextFunction) => {
      const playerId = req.playerId!;
      action(playerId, req)
        .then(() => leaderboard.getOverview(playerId, clock.now()))
        .then((overview) => res.json({ ...overview, serverTime: clock.now().toISOString() }))
        .catch(next);
    };

  router.get('/leaderboards', auth, limiter, handle(async () => undefined));
  router.post('/leaderboards/membership', auth, limiter, handle((id) => leaderboard.join(id, clock.now())));
  router.delete('/leaderboards/membership', auth, limiter, handle((id) => leaderboard.leave(id, clock.now())));
  router.post(
    '/leaderboards/nickname',
    auth,
    limiter,
    handle(async (id) => {
      if (!(await leaderboard.changeNickname(id))) throw notJoined();
    }),
  );
  router.put(
    '/leaderboards/region',
    auth,
    limiter,
    handle(async (id, req) => {
      const body = positionSchema.safeParse(req.body);
      if (!body.success) {
        throw Errors.badRequest('VALIDATION_ERROR', 'Invalid position.', { issues: body.error.issues });
      }
      // The position is only used here. Just the district is stored.
      const district = findDistrict(body.data.latitude, body.data.longitude);
      if (!district) throw Errors.badRequest('REGION_NOT_SUPPORTED', 'There is no district leaderboard here yet.');
      const result = await leaderboard.shareRegion(id, district.code, clock.now());
      if (result === 'not_joined') throw notJoined();
      if (result === 'locked') throw Errors.conflict('REGION_LOCKED', 'You can join a district again next month.');
    }),
  );
  router.delete('/leaderboards/region', auth, limiter, handle((id) => leaderboard.stopSharingRegion(id)));
  router.post(
    '/coupons/:id/redeem',
    auth,
    limiter,
    handle(async (id, req) => {
      const couponId = z.string().uuid().safeParse(req.params['id']);
      if (!couponId.success) throw Errors.badRequest('INVALID_COUPON_ID', 'Coupon ID must be a valid UUID.');
      if (!(await leaderboard.redeemCoupon(id, couponId.data, clock.now()))) throw Errors.notFound('Coupon not found.');
    }),
  );
  router.post('/coupons/:id/voucher', auth, limiter, (req: Request, res: Response, next: NextFunction) => {
    (async () => {
      if (!voucherCipher) throw Errors.unavailable('VOUCHERS_NOT_CONFIGURED', 'Vouchers are not available right now.');
      const couponId = z.string().uuid().safeParse(req.params['id']);
      const voucher =
        couponId.success && (await leaderboard.revealVoucher(req.playerId!, couponId.data, voucherCipher, clock.now()));
      if (!voucher) throw Errors.notFound('No approved voucher found.');
      res.set('Cache-Control', 'no-store').json(voucher);
    })().catch(next);
  });
  return router;
}
