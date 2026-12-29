CREATE TABLE `poker_agent_tracks` (
	`style` text NOT NULL,
	`mode` text NOT NULL,
	`policy` text NOT NULL,
	`hands` integer DEFAULT 0 NOT NULL,
	`preflop` integer DEFAULT 0 NOT NULL,
	`flop` integer DEFAULT 0 NOT NULL,
	`turn` integer DEFAULT 0 NOT NULL,
	`river` integer DEFAULT 0 NOT NULL,
	`through` integer DEFAULT 0 NOT NULL,
	`lease` text,
	`lease_until` integer DEFAULT 0 NOT NULL,
	`manual_at` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`style`, `mode`),
	FOREIGN KEY (`style`) REFERENCES `poker_agent_roster`(`style`) ON UPDATE no action ON DELETE no action
);
