-- D-034: a cash-on-delivery checkout is paid once its delivery is completed.
-- New deliveries set this in the same transaction; this marks checkouts delivered before the rule.

UPDATE checkouts ck
SET payment_status = 'paid', updated_at = NOW()
FROM delivery_tasks dt
WHERE dt.checkout_id = ck.id
  AND dt.status = 'delivered'
  AND ck.payment_method = 'cod'
  AND ck.payment_status = 'pending';
