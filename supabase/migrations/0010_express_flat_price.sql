-- 0010_express_flat_price.sql
--
-- Brandon, 2026-12-23: the Express Wash is $140 every time, one-off or
-- monthly, no longer $100 to $130. A ceiling equal to the floor is what makes
-- it flat. See docs/DECISIONS.md#0029.

update public.services
set base_price_cents = 14000, max_price_cents = 14000
where slug = 'express-wash';
