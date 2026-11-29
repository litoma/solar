-- 13.2 kWh 実測記録開始前 (〜 2026-11-22 22:30 JST) の既存 minute_samples レコードへカタログ値 13.3 kWh を記録する
UPDATE minute_samples
SET batt_cap_kwh = 13.3
WHERE batt_cap_kwh IS NULL
  AND ts < COALESCE(
    (SELECT MIN(ts) FROM minute_samples WHERE batt_cap_kwh IS NOT NULL),
    9999999999
  );
