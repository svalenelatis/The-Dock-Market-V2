-- ============================================================
-- MIGRATION: A player can start again after an admin deletes them
--
-- Deleting a player keeps their login, but only the signup trigger made player
-- records, and it runs once, when the email is confirmed. create_player() is
-- that trigger's code, and the backend now calls it too, for a signed-in
-- account that has no player.
--
-- Apply this before deploying the backend and frontend that need it.
-- ============================================================

-- Makes a player for a confirmed account, with a home port and no assets yet:
-- the ship, factory and gold come from onboarding. Returns the player's id.
-- Does nothing if the account already has a player.
CREATE OR REPLACE FUNCTION public.create_player(p_user_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user auth.users%ROWTYPE;
    v_home UUID;
    v_username TEXT;
BEGIN
    IF EXISTS (SELECT 1 FROM players WHERE id = p_user_id) THEN
        RETURN p_user_id;
    END IF;

    SELECT * INTO v_user FROM auth.users WHERE id = p_user_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Account not found' USING ERRCODE = 'GM404';
    END IF;
    IF v_user.email_confirmed_at IS NULL THEN
        RAISE EXCEPTION 'Confirm your email address first' USING ERRCODE = 'GM400';
    END IF;

    -- New players live in Katu, or the first open city if it was renamed or retired
    SELECT id INTO v_home FROM cities WHERE active ORDER BY (name = 'Katu') DESC, name LIMIT 1;

    v_username := COALESCE(
        NULLIF(btrim(v_user.raw_user_meta_data ->> 'username'), ''),
        split_part(v_user.email, '@', 1)
    );
    IF EXISTS (SELECT 1 FROM players WHERE username = v_username) THEN
        v_username := v_username || '-' || left(replace(p_user_id::text, '-', ''), 6);
    END IF;

    INSERT INTO players (id, email, username, gold, home_port_id, onboarding_complete)
    VALUES (p_user_id, v_user.email, v_username, 100, v_home, false)
    ON CONFLICT (id) DO NOTHING;
    RETURN p_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_player(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_player(UUID) TO service_role;

-- The signup trigger now uses it. It still runs only when an email is first confirmed.
CREATE OR REPLACE FUNCTION public.handle_new_user_signup()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF OLD.email_confirmed_at IS NOT NULL OR NEW.email_confirmed_at IS NULL THEN
        RETURN NEW;
    END IF;
    PERFORM create_player(NEW.id);
    RETURN NEW;
END;
$$;
