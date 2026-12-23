import {
  ConnectClient,
  ListSecurityProfileApplicationsCommand,
  ListSecurityProfilesCommand,
  UpdateSecurityProfileCommand,
} from '@aws-sdk/client-connect';
import { CloudFormationCustomResourceEvent, Context } from 'aws-lambda';
import { mockClient } from 'aws-sdk-client-mock';
import { handler } from '../backend/SecurityProfileProvider';

const connectMock = mockClient(ConnectClient);

const allow = {
  RequestType: 'Create',
  ResourceType: 'Custom::AllowApplication',
  ResourceProperties: {
    connectInstanceArn: 'arn:aws:connect:us-east-1:111111111111:instance/abc',
    namespace: 'flow-config',
    permissions: ['Contact.Attributes.View'],
    securityProfileName: 'Admin',
  },
} as unknown as CloudFormationCustomResourceEvent;

describe('SecurityProfileProvider', () => {
  beforeEach(() => {
    connectMock.reset();
  });

  test('keeps the applications of every page', async () => {
    const first = { Namespace: 'first', ApplicationPermissions: ['a'] };
    const second = { Namespace: 'second', ApplicationPermissions: ['b'] };
    connectMock.on(ListSecurityProfilesCommand).resolves({
      SecurityProfileSummaryList: [{ Name: 'Admin', Arn: 'profile-arn' }],
    });
    connectMock
      .on(ListSecurityProfileApplicationsCommand)
      .rejects(new Error('The page token was not sent'))
      .on(
        ListSecurityProfileApplicationsCommand,
        {
          InstanceId: 'abc',
          SecurityProfileId: 'profile-arn',
          NextToken: undefined,
        },
        true
      )
      .resolvesOnce({ Applications: [first], NextToken: 'page-2' })
      .on(ListSecurityProfileApplicationsCommand, { NextToken: 'page-2' })
      .resolves({ Applications: [second] });

    await handler(allow, {} as Context);

    const [update] = connectMock.commandCalls(UpdateSecurityProfileCommand);
    expect(update.args[0].input.Applications).toEqual([
      first,
      second,
      {
        Namespace: 'flow-config',
        ApplicationPermissions: ['Contact.Attributes.View'],
      },
    ]);
  });
});
