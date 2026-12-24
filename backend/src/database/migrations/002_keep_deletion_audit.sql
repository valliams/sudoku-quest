-- The cascade removed the deletion request together with the player it documents.
-- Keep the row (it holds only an opaque player id) as proof that the deletion was carried out.
ALTER TABLE account_deletion_requests
  DROP CONSTRAINT IF EXISTS account_deletion_requests_player_id_fkey;
