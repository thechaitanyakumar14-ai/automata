-- OPTIONAL. Abhi unique key (station_id, bulletin_no) hai. Agar bulletin number har saal 1 se shuru hota hai,
-- to agle saal wahi number insert nahi hoga. Yeh key mein date jod deta hai. Pehle backup lein aur admin se poochein.
ALTER TABLE `imd_advisory_main`
  DROP INDEX `uk_main_station_bulletin`,
  ADD UNIQUE KEY `uk_main_station_bulletin` (`station_id`, `bulletin_no`, `advisory_date`);
