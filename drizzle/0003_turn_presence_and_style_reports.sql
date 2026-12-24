CREATE TABLE `poker_presence` (
	`code` text NOT NULL,
	`user_id` text NOT NULL,
	`seen_at` integer NOT NULL,
	PRIMARY KEY(`code`, `user_id`)
);
--> statement-breakpoint
CREATE TABLE `poker_reports` (
	`user_id` text PRIMARY KEY NOT NULL,
	`request_id` text NOT NULL,
	`locked_until` integer NOT NULL,
	`report` text
);
