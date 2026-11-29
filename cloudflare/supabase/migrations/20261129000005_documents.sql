-- Documents: the owner's folders for files from the iPhone, iCloud Drive and the Mac, on the
-- Documents page of Nexus live. Files land in the owner's own folder of the documents bucket
-- (storage RLS: read and add own, never overwrite or delete). Business files go to the
-- expense agent, which books them or queues them for the Claude batch; Important files are
-- kept, not booked. A folder made on the page needs no change here.
insert into public.app_config (key, value, description) values
  ('documents.folders',
   '{"business": {"label": "Business", "path": "business", "description": "Receipts, supplier invoices and invoices you sent. The expense agent reads and books each one, or asks you in Review.", "kinds": [{"kind": "receipt", "label": "Receipt or supplier invoice"}, {"kind": "sales_invoice", "label": "Invoice you sent"}]}, "important": {"label": "Important", "path": "important", "description": "Documents to keep safe and find again. Kept as they are, never booked.", "folders": ["Contracts", "Tax and government", "Insurance", "Personal"]}}',
   'Documents page folders: business kinds go to the expense agent; important folders are kept only (more can be made on the page)'),
  ('documents.list_max', '200', 'Most files the Documents page lists per folder'),
  ('documents.link_seconds', '300', 'Seconds an Open link on the Documents page stays valid')
on conflict (key) do nothing;
