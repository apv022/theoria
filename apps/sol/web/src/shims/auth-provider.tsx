/** There are no accounts in this app: whoever can open it is the owner. */
export const useAuth = () => ({
  identity: undefined,
  status: "local" as const,
  configured: false,
});
