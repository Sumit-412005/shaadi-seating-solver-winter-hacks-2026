/** Users of the development user pool, for the scripts. The app itself has no sign-up. */
import { randomBytes } from 'node:crypto';
import { AdminCreateUserCommand, AdminDeleteUserCommand, AdminInitiateAuthCommand, AdminSetUserPasswordCommand, CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { REGION } from './session.js';

/** @returns {string} Follows the password policy of the pool. */
export const newPassword = () => `${randomBytes(18).toString('base64url')}aA1`;

/** An address that belongs to nobody. @param {string} prefix */
export const temporaryAddress = (prefix) => `${prefix}-${randomBytes(4).toString('hex')}@example.com`;

/** @param {{ UserPoolId: string, UserPoolClientId: string }} outputs  Of the application stack. */
export function createUserAdmin({ UserPoolId, UserPoolClientId }, client = new CognitoIdentityProviderClient({ region: REGION })) {
  return {
    /** Creates the user without sending a message. @returns {Promise<boolean>} `false` if the user existed already. */
    async create(Username) {
      try {
        await client.send(new AdminCreateUserCommand({ UserPoolId, Username, MessageAction: 'SUPPRESS', UserAttributes: [{ Name: 'email', Value: Username }, { Name: 'email_verified', Value: 'true' }] }));
        return true;
      } catch (error) {
        if (error.name === 'UsernameExistsException') return false;
        throw error;
      }
    },
    setPassword: (Username, Password, { permanent = true } = {}) => client.send(new AdminSetUserPasswordCommand({ UserPoolId, Username, Password, Permanent: permanent })),
    /** @returns {Promise<string>} An access token for the API. */
    async signIn(Username, Password) {
      const { AuthenticationResult } = await client.send(new AdminInitiateAuthCommand({ UserPoolId, ClientId: UserPoolClientId, AuthFlow: 'ADMIN_USER_PASSWORD_AUTH', AuthParameters: { USERNAME: Username, PASSWORD: Password } }));
      return AuthenticationResult.AccessToken;
    },
    remove: (Username) => client.send(new AdminDeleteUserCommand({ UserPoolId, Username })),
  };
}
