-- Normalize seeded carrier display names to accented Vietnamese and unified mock carrier branding.
-- Only updates rows whose name still equals the original unaccented seed value.
UPDATE carrier_configs
SET name = 'Giao Hàng Nhanh (GHN)',
    updated_at = NOW()
WHERE carrier_code = 'ghn'
  AND name = 'Giao Hang Nhanh (GHN)';

UPDATE carrier_configs
SET name = 'Giao Hàng Tiết Kiệm (GHTK)',
    updated_at = NOW()
WHERE carrier_code = 'ghtk'
  AND name = 'Giao Hang Tiet Kiem (GHTK)';

UPDATE carrier_configs
SET name = 'Chuyển phát Nexus',
    updated_at = NOW()
WHERE carrier_code = 'mock_express'
  AND name = 'Mock Express';
