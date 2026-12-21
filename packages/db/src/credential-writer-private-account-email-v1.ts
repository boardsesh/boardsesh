// Canonical 0377. Private commands never need the request table or link hashes.
export default [
  {
    name: 'account_email_proofs',
    shape: {
      columns: [
        ['user_id', 'text', true, '', '', null],
        ['email', 'text', true, '', '', null],
        ['source', 'text', true, '', '', null],
        ['verified_at', 'timestamp with time zone', true, '', '', 'now()'],
      ],
      indexes: ['CREATE UNIQUE INDEX account_email_proofs_pkey ON public.account_email_proofs USING btree (user_id)'],
      constraints: ['PRIMARY KEY (user_id)', 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE'],
    },
  },
];
