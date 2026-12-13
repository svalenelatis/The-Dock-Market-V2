-- ============================================================
-- MIGRATION: Prevent username collisions from blocking email verification
--
-- Problem: handle_new_user_signup() derives username from the email's local
-- part (the frontend sends no username). players.username is UNIQUE, so a
-- second tester with the same local part (alex@a.com, alex@b.com) causes a
-- unique violation inside the trigger, which aborts the email-confirmation
-- update. The account can never be verified and never gets a player row.
--
-- Solution: If the derived username is taken, append a short suffix from the
-- user's UUID. Behaviour is otherwise identical to migration 008.
--
-- See docs/playtest-stability-plan.md (D5).
-- ============================================================

CREATE OR REPLACE FUNCTION public.handle_new_user_signup()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    default_city_id UUID;
    v_username TEXT;
BEGIN
    -- Only proceed if email_confirmed_at just changed from NULL to a value
    IF OLD.email_confirmed_at IS NOT NULL THEN
        RETURN NEW;
    END IF;

    IF NEW.email_confirmed_at IS NULL THEN
        RETURN NEW;
    END IF;

    -- Check if player record already exists (safety guard)
    IF EXISTS (SELECT 1 FROM players WHERE id = NEW.id) THEN
        RETURN NEW;
    END IF;

    -- Pick Katu as the default home port (central hub city)
    SELECT id INTO default_city_id FROM cities WHERE name = 'Katu' LIMIT 1;

    -- Derive a username, de-duplicating with a short UUID suffix on collision
    v_username := COALESCE(
        NULLIF(btrim(NEW.raw_user_meta_data ->> 'username'), ''),
        split_part(NEW.email, '@', 1)
    );

    IF EXISTS (SELECT 1 FROM players WHERE username = v_username) THEN
        v_username := v_username || '-' || left(replace(NEW.id::text, '-', ''), 6);
    END IF;

    -- Create the player record only — ship and factory come from onboarding UI
    INSERT INTO players (id, email, username, gold, home_port_id, onboarding_complete)
    VALUES (
        NEW.id,
        NEW.email,
        v_username,
        100,
        default_city_id,
        false  -- Must complete onboarding flow
    );

    RETURN NEW;
END;
$$;

-- The trigger from migration 008 (on_auth_user_email_verified) already points at
-- this function, so it does not need to be recreated.
