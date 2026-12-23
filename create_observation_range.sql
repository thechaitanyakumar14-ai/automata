-- Ek baar HeidiSQL mein igkv_cropdoctor par chalayein.
-- PDF ke "Weather recorded from ... to ..." table ka min-max. Ek bulletin = ek row.
CREATE TABLE IF NOT EXISTS `weather_observation_range` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `advisory_main_id` bigint(20) NOT NULL COMMENT 'imd_advisory_main.id',
  `station_id` bigint(20) NOT NULL,
  `observation_from_date` date DEFAULT NULL COMMENT 'observation ki date, forecast ki nahi',
  `observation_to_date` date DEFAULT NULL,
  `rainfall` decimal(6,2) DEFAULT NULL,
  `max_temperature_from` decimal(5,2) DEFAULT NULL,
  `max_temperature_to` decimal(5,2) DEFAULT NULL,
  `min_temperature_from` decimal(5,2) DEFAULT NULL,
  `min_temperature_to` decimal(5,2) DEFAULT NULL,
  `relative_humidity_1_from` decimal(5,2) DEFAULT NULL COMMENT 'subah',
  `relative_humidity_1_to` decimal(5,2) DEFAULT NULL,
  `relative_humidity_2_from` decimal(5,2) DEFAULT NULL COMMENT 'dopahar',
  `relative_humidity_2_to` decimal(5,2) DEFAULT NULL,
  `wind_speed_from` decimal(5,2) DEFAULT NULL,
  `wind_speed_to` decimal(5,2) DEFAULT NULL,
  `create_datetime` datetime DEFAULT current_timestamp(),
  `update_datetime` datetime DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_observation_range_main` (`advisory_main_id`),
  KEY `idx_observation_range_station` (`station_id`),
  CONSTRAINT `fk_observation_range_main` FOREIGN KEY (`advisory_main_id`) REFERENCES `imd_advisory_main` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_observation_range_station` FOREIGN KEY (`station_id`) REFERENCES `weather_station` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
