CREATE TABLE `poker_bookmarks` (
	`user_id` text NOT NULL,
	`code` text NOT NULL,
	`hand` integer NOT NULL,
	`note` text NOT NULL,
	`snapshot` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `code`, `hand`)
);
--> statement-breakpoint
CREATE TABLE `poker_profiles` (
	`user_id` text PRIMARY KEY NOT NULL,
	`nickname` text NOT NULL,
	`preset` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `poker_public_chat` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` text NOT NULL,
	`request_id` text NOT NULL,
	`nickname` text NOT NULL,
	`body` text NOT NULL,
	`sent_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `poker_public_chat_request` ON `poker_public_chat` (`user_id`,`request_id`);