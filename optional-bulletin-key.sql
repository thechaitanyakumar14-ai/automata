-- Ek baar chalana hai. Bulletin number har saal 1 se shuru hota hai, par abhi unique key (station_id, bulletin_no) hai,
-- isliye 2026 ka No. 5 hone par 2025 ka No. 5 insert nahi hota. Yeh key mein date jod deta hai. Koi row nahi badalti.
-- Pehle backup lein aur database admin se poochein.
ALTER TABLE `imd_advisory_main`
  DROP INDEX `uk_main_station_bulletin`,
  ADD UNIQUE KEY `uk_main_station_bulletin` (`station_id`, `bulletin_no`, `advisory_date`);
