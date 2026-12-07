-- Rollback of 0125. Refused once any emergency was declared: the declaration and its review are audit evidence.
DO $$ BEGIN
  IF EXISTS (SELECT FROM public.ue_support_emergency_access) THEN
    RAISE EXCEPTION 'UE_SUPPORT_EMERGENCY_RETAINED';
  END IF;
END $$;
DROP TABLE public.ue_support_emergency_access;
DROP FUNCTION public.ue_support_emergency_guard();
