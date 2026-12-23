-- 0010_wash_prices.sql
--
-- Brandon, 2026-12-23: the Express Wash is $140 every time, one-off or
-- monthly, no longer $100 to $130. The Luxe moves up to $150 to $190 so it
-- never costs the same. The Beezy Wash stays $200 to $300. A ceiling equal to
-- the floor is what makes a price flat. See docs/DECISIONS.md#0029.

update public.services
set base_price_cents = 14000, max_price_cents = 14000
where slug = 'express-wash';

update public.services
set base_price_cents = 15000, max_price_cents = 19000
where slug = 'luxe-wash';
