export const initialResendRequestState = Object.freeze({
  requestId: 0,
  status: 'idle',
  message: '',
  error: null,
});

export function resendRequestReducer(state, action) {
  if (action.type === 'attempt') {
    if (!Number.isSafeInteger(action.requestId) || action.requestId <= state.requestId) return state;
    return { requestId: action.requestId, status: 'idle', message: '', error: null };
  }

  if (action.requestId !== state.requestId) return state;

  switch (action.type) {
    case 'pending':
      return { requestId: state.requestId, status: 'pending', message: '', error: null };
    case 'succeeded':
      if (state.status !== 'pending') return state;
      return { requestId: state.requestId, status: 'success', message: action.message, error: null };
    case 'failed':
      if (state.status !== 'pending') return state;
      return { requestId: state.requestId, status: 'error', message: '', error: action.error };
    default:
      return state;
  }
}
