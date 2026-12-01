// Pure UI state helpers for AdminCarriersPanel.
// Backend POST /api/v1/admin/carriers/{code}/test (shipping.v1.AdminTestCarrierRequest) only tests
// the persisted encrypted token and does not accept a draft api_token in the request body.

export const CARRIER_UNSAVED_TOKEN_HINT = "Lưu cấu hình trước khi kiểm tra kết nối";

export interface CarrierConnectionTestState {
  disabled: boolean;
  hasUnsavedToken: boolean;
  helperText: string | null;
}

/**
 * Computes whether the "Kiểm tra kết nối" button should be disabled.
 * Locks testing whenever a non-empty draft `api_token` has not been saved yet,
 * preventing admins from unknowingly testing the previously stored token.
 */
export function getCarrierConnectionTestState(input: {
  draftApiToken: string | null | undefined;
  isSaving: boolean;
  isTesting: boolean;
}): CarrierConnectionTestState {
  const hasUnsavedToken = (input.draftApiToken ?? "").trim().length > 0;
  return {
    disabled: input.isSaving || input.isTesting || hasUnsavedToken,
    hasUnsavedToken,
    helperText: hasUnsavedToken ? CARRIER_UNSAVED_TOKEN_HINT : null,
  };
}
