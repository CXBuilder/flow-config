import {
  Application,
  ConnectClient,
  ListSecurityProfileApplicationsCommand,
  ListSecurityProfilesCommand,
  UpdateSecurityProfileCommand,
} from '@aws-sdk/client-connect';
import { CloudFormationCustomResourceEvent } from 'aws-lambda/trigger/cloudformation-custom-resource';
import { Context } from 'aws-lambda';
import { AllowApplicationProps } from '../infrastructure/SecurityProfileProvider/SecurityProfileProvider.interface';
import { logEvent, logger } from './shared/logger';
import { patient, withDeadline } from './shared/throttling';

const connectClient = patient(new ConnectClient());

const getProfileId = async (
  instanceId: string,
  name: string
): Promise<string | undefined> => {
  let nextToken: string | undefined;
  do {
    const profiles = await connectClient.send(
      new ListSecurityProfilesCommand({
        InstanceId: instanceId,
        NextToken: nextToken,
      })
    );
    const profile = profiles.SecurityProfileSummaryList?.find(
      (x) => x.Name?.toLowerCase() === name.toLowerCase()
    );
    if (profile) {
      return profile.Arn!;
    }
    nextToken = profiles.NextToken;
  } while (nextToken);
  return undefined;
};

const getProfileApplications = async (
  instanceId: string,
  profileArn: string
): Promise<Application[]> => {
  let apps: Application[] = [];

  let nextToken: string | undefined;
  do {
    const result = await connectClient.send(
      new ListSecurityProfileApplicationsCommand({
        InstanceId: instanceId,
        SecurityProfileId: profileArn,
        NextToken: nextToken,
      })
    );
    apps = apps.concat(result.Applications ?? []);
    nextToken = result.NextToken;
  } while (nextToken);

  return apps;
};

/**
 * @returns true if the profile already had access to the application
 */
const upsertAppAccess = async (
  instanceId: string,
  profileArn: string,
  namespace: string,
  permissions: string[]
): Promise<boolean> => {
  const apps = await getProfileApplications(instanceId, profileArn);
  let app = apps.find((x) => x.Namespace === namespace);
  const existed = app !== undefined;
  if (!app) {
    app = {
      Namespace: namespace,
      ApplicationPermissions: permissions,
    };
    apps.push(app);
  }

  app.ApplicationPermissions = permissions;

  await connectClient.send(
    new UpdateSecurityProfileCommand({
      InstanceId: instanceId,
      SecurityProfileId: profileArn,
      Applications: apps,
    })
  );
  return existed;
};

const deleteAppAccess = async (
  instanceId: string,
  profileArn: string,
  namespace: string
) => {
  const apps = await getProfileApplications(instanceId, profileArn);

  await connectClient.send(
    new UpdateSecurityProfileCommand({
      InstanceId: instanceId,
      SecurityProfileId: profileArn,
      Applications: apps.filter((x) => x.Namespace !== namespace),
    })
  );
};

/**
 * Physical ID of a grant that was there before the stack. Delete leaves it.
 * A grant that the stack added has the namespace as its ID, also in stacks deployed by older versions.
 */
const preexistingId = (namespace: string) => `${namespace}|preexisting`;

const allowApplication = async (event: CloudFormationCustomResourceEvent) => {
  const { ResourceProperties } = event;
  const { connectInstanceArn, namespace, permissions, securityProfileName } =
    ResourceProperties as unknown as AllowApplicationProps;
  const instanceId = connectInstanceArn.split('/').pop()!;

  const profileArn = await getProfileId(instanceId, securityProfileName).catch(
    (error: Error) => {
      // The instance is gone, and the access with it
      if (
        event.RequestType === 'Delete' &&
        error.name === 'ResourceNotFoundException'
      ) {
        return undefined;
      }
      throw error;
    }
  );
  if (!profileArn) {
    logger.error(
      `Unable to locate security profile named ${securityProfileName}`
    );
    return;
  }

  if (event.RequestType === 'Delete') {
    if (event.PhysicalResourceId === namespace) {
      await deleteAppAccess(instanceId, profileArn, namespace);
    } else {
      logger.info(
        `Leaving access to ${namespace}: it was not added by this stack`
      );
    }
    return { PhysicalResourceId: event.PhysicalResourceId };
  }

  const existed = await upsertAppAccess(
    instanceId,
    profileArn,
    namespace,
    permissions
  );
  if (
    event.RequestType === 'Update' &&
    [namespace, preexistingId(namespace)].includes(event.PhysicalResourceId)
  ) {
    // A new ID would make CloudFormation delete the old one, and with it the access
    return { PhysicalResourceId: event.PhysicalResourceId };
  }
  return { PhysicalResourceId: existed ? preexistingId(namespace) : namespace };
};

const provide = async (
  event: CloudFormationCustomResourceEvent,
  context: Context
) => {
  logEvent(event, context);

  const { ResourceType } = event;

  try {
    if (ResourceType === 'Custom::AllowApplication') {
      return await allowApplication(event);
    } else {
      throw new Error(`Unknown Resource Type: ${ResourceType}`);
    }
  } catch (error) {
    logger.error('Unhandled Error', error as Error);
    throw error;
  }
};

export const handler = withDeadline(provide);
