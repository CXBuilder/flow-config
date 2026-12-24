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

  describe('access that was there before the stack', () => {
    const app = {
      Namespace: 'flow-config',
      ApplicationPermissions: ['ACCESS'],
    };
    const other = { Namespace: 'other', ApplicationPermissions: ['ACCESS'] };

    const send = async (
      RequestType: string,
      applications: object[],
      PhysicalResourceId?: string
    ) => {
      connectMock.on(ListSecurityProfilesCommand).resolves({
        SecurityProfileSummaryList: [{ Name: 'Admin', Arn: 'profile-arn' }],
      });
      connectMock
        .on(ListSecurityProfileApplicationsCommand)
        .resolves({ Applications: applications });
      const result = await handler(
        {
          ...allow,
          RequestType,
          PhysicalResourceId,
        } as unknown as CloudFormationCustomResourceEvent,
        {} as Context
      );
      return {
        id: result?.PhysicalResourceId,
        written: connectMock
          .commandCalls(UpdateSecurityProfileCommand)
          .map((call) => call.args[0].input.Applications),
      };
    };

    test('Create records it in the physical ID', async () => {
      expect((await send('Create', [other, app])).id).toBe(
        'flow-config|preexisting'
      );
    });

    test('Create keeps the plain physical ID when it adds the access', async () => {
      expect((await send('Create', [other])).id).toBe('flow-config');
    });

    test.each(['flow-config', 'flow-config|preexisting'])(
      'Update keeps the physical ID %s',
      async (id) => {
        expect((await send('Update', [other, app], id)).id).toBe(id);
      }
    );

    test('Update to another namespace returns a new physical ID', async () => {
      expect((await send('Update', [other], 'old-namespace')).id).toBe(
        'flow-config'
      );
    });

    test('Delete leaves it', async () => {
      const { id, written } = await send(
        'Delete',
        [other, app],
        'flow-config|preexisting'
      );
      expect(id).toBe('flow-config|preexisting');
      expect(written).toEqual([]);
    });

    test('Delete removes access the stack added, also with an older version', async () => {
      const { id, written } = await send(
        'Delete',
        [other, app],
        'flow-config'
      );
      expect(id).toBe('flow-config');
      expect(written).toEqual([[other]]);
    });

    test('Delete accepts that the instance is gone, and no other error', async () => {
      const remove = {
        ...allow,
        RequestType: 'Delete',
        PhysicalResourceId: 'flow-config',
      } as unknown as CloudFormationCustomResourceEvent;
      const fail = (name: string) =>
        connectMock
          .on(ListSecurityProfilesCommand)
          .rejects(Object.assign(new Error(name), { name }));

      fail('ResourceNotFoundException');
      await expect(handler(remove, {} as Context)).resolves.toBeUndefined();
      await expect(handler(allow, {} as Context)).rejects.toThrow();
      fail('AccessDeniedException');
      await expect(handler(remove, {} as Context)).rejects.toThrow();
    });

    test('Delete after a Create that found no security profile changes nothing', async () => {
      const { written } = await send('Delete', [other, app], 'a-request-id');
      expect(written).toEqual([]);
    });
  });
});
