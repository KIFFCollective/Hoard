CREATE TABLE `gc_repo_state` (
	`namespace` text NOT NULL,
	`repo` text NOT NULL,
	`last_marked_at` text,
	`last_result` text,
	`started_at` text,
	`revisit_at` text,
	`upload_due_at` text,
	`refs_hash` text,
	`failures` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`namespace`, `repo`)
);
