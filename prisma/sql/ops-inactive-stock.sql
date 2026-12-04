SELECT 'ON_HAND' AS source, b.product_id, b.location_id, b.on_hand AS quantity,
       l.is_active AS location_active, p.is_active AS product_active
FROM stock_balances b
JOIN locations l ON l.id = b.location_id
JOIN products  p ON p.id = b.product_id
WHERE b.on_hand > 0 AND (l.is_active = false OR p.is_active = false)
UNION ALL
SELECT 'IN_TRANSIT', s.product_id, s.to_location_id, s.quantity,
       l.is_active, p.is_active
FROM stock_in_transit s
JOIN locations l ON l.id = s.to_location_id
JOIN products  p ON p.id = s.product_id
WHERE l.is_active = false OR p.is_active = false
ORDER BY product_id, location_id;
