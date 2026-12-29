CREATE TABLE `poker_agent_roster` (
	`style` text PRIMARY KEY NOT NULL,
	`policy` text NOT NULL,
	`hands` integer DEFAULT 0 NOT NULL,
	`preflop` integer DEFAULT 0 NOT NULL,
	`flop` integer DEFAULT 0 NOT NULL,
	`turn` integer DEFAULT 0 NOT NULL,
	`river` integer DEFAULT 0 NOT NULL,
	`through` integer DEFAULT 0 NOT NULL,
	`lease` text,
	`lease_until` integer DEFAULT 0 NOT NULL,
	`manual_at` integer DEFAULT 0 NOT NULL
);
