import * as cdk from 'aws-cdk-lib';
import {
  IUserPool,
  UserPool,
  UserPoolClient,
  UserPoolClientIdentityProvider,
  CfnUserPoolGroup,
} from 'aws-cdk-lib/aws-cognito';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import { IVpc, ISecurityGroup, ISubnet } from 'aws-cdk-lib/aws-ec2';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import { Key } from 'aws-cdk-lib/aws-kms';
import { Construct } from 'constructs';
import { Api } from './api/Api';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { EmailSubscription } from 'aws-cdk-lib/aws-sns-subscriptions';
import { SecurityProfileProvider } from './SecurityProfileProvider';
import { CfnIntegrationAssociation } from 'aws-cdk-lib/aws-connect';
import { CfnApplication } from 'aws-cdk-lib/aws-appintegrations';
import { GetConfig } from './GetConfig';

/**
 * Cognito configuration for FlowConfig stack
 */
export interface CognitoConfig {
  readonly userPoolId: string;

  /**
   * Full domain name
   */
  readonly domain: string;

  /**
   * If provided, client will auth to SSO. Otherwise will auth to user pool
   */
  readonly ssoProviderName?: string;
}

/**
 * VPC configuration for API Gateway
 * If provided, the API will be deployed in a private VPC.
 */
export interface ApiVpcConfig {
  /**
   * The VPC ID to use for the API
   */
  readonly vpcId: string;
  /**
   * The VPC endpoint ID to use for the API
   */
  readonly vpcEndpointId: string;
}

/**
 * Lambda VPC configuration
 */
export interface LambdaVpcConfig {
  /**
   * The VPC ID to deploy resources into
   */
  readonly vpcId: string;

  /**
   * Security group IDs for Lambda functions
   */
  readonly securityGroupIds: string[];

  /**
   * Private subnet IDs for Lambda functions
   */
  readonly subnetIds: string[];
}

/**
 * Global table configuration for multi-region deployments
 */
export interface GlobalTableConfig {
  /**
   * Whether this is the primary region that creates the global table
   */
  readonly isPrimaryRegion: boolean;

  /**
   * List of all regions that should have replicas
   * Only used by the primary region
   */
  readonly replicaRegions?: string[];

  /**
   * ARN of the customer managed KMS key in each replica region, by region.
   * Required for every replica region if the stack of the primary region sets `tableKeyArn`.
   */
  readonly replicaKeyArns?: { [region: string]: string };
}

/**
 * Internal interface for resolved VPC resources
 */
export interface ResolvedVpcConfig {
  readonly vpc: IVpc;
  readonly lambdaSecurityGroups: ISecurityGroup[];
  readonly privateSubnets: ISubnet[];
}

export interface FlowConfigStackProps extends cdk.StackProps {
  /**
   * Used for resource naming. Will also be the name of the Connect Lambda
   * @example `cxbuilder-flow-config`
   */
  readonly prefix: string;
  readonly cognito: CognitoConfig;
  readonly connectInstanceArn: string;

  /**
   * Who to notify for unhandled exceptions
   */
  readonly alertEmails: string[];

  /**
   * Turns on termination protection for the stack, and deletion protection and retention for the table.
   * Set it for any table with live data, unless you set `tableRemovalPolicy` and `tableDeletionProtection`.
   * @default false
   */
  readonly prod?: boolean;

  /**
   * Name of the DynamoDB table.
   * Changing it on a deployed stack replaces the table with an empty one.
   * @default - the prefix
   */
  readonly tableName?: string;

  /**
   * ARN of an existing table to use instead of creating one. It needs the partition key `id` (string).
   * The stack never changes or deletes it. If a customer managed key encrypts it, set `tableKeyArn` too.
   * Cannot be combined with `globalTable` or the other table settings.
   * @default - a new table
   */
  readonly existingTableArn?: string;

  /**
   * What happens to the table when it is removed from the stack or the stack is deleted
   * @default - RETAIN if `prod` is true, otherwise DESTROY
   */
  readonly tableRemovalPolicy?: cdk.RemovalPolicy;

  /**
   * Whether DynamoDB refuses to delete the table and its replicas
   * @default - the value of `prod`
   */
  readonly tableDeletionProtection?: boolean;

  /**
   * ARN of the customer managed KMS key that encrypts the table in the region of this stack
   * @default - a key owned by DynamoDB
   */
  readonly tableKeyArn?: string;

  /**
   * Set to false if the groups FlowConfigAdmin, FlowConfigEdit and FlowConfigRead already exist in the user pool.
   * On a stack that created the groups, this deletes them together with their memberships.
   * @default true
   */
  readonly createCognitoGroups?: boolean;

  /**
   * If provided, the API will be deployed in a VPC.
   */
  readonly apiVpcConfig?: ApiVpcConfig;

  /**
   * If provided, the Lambda functions will be deployed in a VPC.
   * Note: VPC should contain endpoints to: CloudFormation, Lambda, DynamoDB, SNS, and Polly.
   */
  readonly lambdaVpcConfig?: LambdaVpcConfig;

  /**
   * Global table configuration for multi-region deployments.
   * If provided, enables global table support.
   * If undefined, creates a single-region table.
   */
  readonly globalTable?: GlobalTableConfig;

  /**
   * Set to false to remove CXBuilder branding from the web app.
   * @default true
   */
  readonly branding?: boolean;

  /**
   * Whether to associate the app with the Connect Agent Workspace.
   * Set to false to disable automatic association.
   * @default true
   */
  readonly associate3pApp?: boolean;

  /**
   * Log the incoming event of every Lambda function, for troubleshooting.
   * Sign-in tokens are redacted. The events still hold request bodies and, for
   * the Connect Lambda, contact data such as phone numbers and attributes.
   * @default false
   */
  readonly logEvents?: boolean;
}

export class FlowConfigStack extends cdk.Stack {
  userPool: IUserPool;
  private api: Api;
  userPoolClient: UserPoolClient;
  alertTopic: Topic;
  table: cdk.aws_dynamodb.ITable;

  /**
   * Resolved VPC configuration if private deployment is enabled
   */
  private readonly _resolvedVpcConfig?: ResolvedVpcConfig;

  /**
   * Get resolved VPC configuration for child constructs
   * @internal
   */
  public _getResolvedVpcConfig(): ResolvedVpcConfig | undefined {
    return this._resolvedVpcConfig;
  }

  get appUrl(): string {
    return this.api.url;
  }

  constructor(
    scope: Construct,
    id: string,
    public props: FlowConfigStackProps
  ) {
    const {
      prefix,
      cognito,
      alertEmails,
      prod = false,
      lambdaVpcConfig,
    } = props;
    super(scope, id, {
      ...props,
      stackName: props.stackName ?? prefix,
      description:
        props.description ??
        'Web-based interface for managing flow variables and prompts that are dynamically retrieved by Amazon Connect during customer interactions',
      terminationProtection: prod,
    });

    // createLambda explicitly manages log groups, so disable CDK's automatic
    // log group creation to prevent "resource already exists" conflicts when
    // the consuming app enables @aws-cdk/aws-lambda:useCdkManagedLogGroup.
    this.node.setContext('@aws-cdk/aws-lambda:useCdkManagedLogGroup', false);

    // Resolve VPC configuration if provided
    this._resolvedVpcConfig = lambdaVpcConfig
      ? this.resolveVpcConfig(lambdaVpcConfig)
      : undefined;

    // DynamoDB table for storing flow configs
    this.table = this.createTable();

    this.alertTopic = new Topic(this, 'AlertTopic', {
      topicName: `${prefix}-error-alerts`,
    });
    alertEmails.forEach((e) =>
      this.alertTopic.addSubscription(new EmailSubscription(e))
    );

    this.userPool = UserPool.fromUserPoolId(
      this,
      'UserPool',
      cognito.userPoolId
    );

    const getConfig = new GetConfig(this);
    this.api = new Api(this);

    this.userPoolClient = this.createUserPoolClient();
    if (props.createCognitoGroups !== false) {
      this.createUserPoolGroups();
    }

    this.associate3pApp();

    new cdk.CfnOutput(this, 'AppUrl', {
      value: this.appUrl,
      description: 'Base URL for the Flow Config application',
    });
    new cdk.CfnOutput(this, 'ApiUrl', {
      value: `${this.appUrl}/api`,
      description: 'Base URL for the Flow Config API',
    });
    new cdk.CfnOutput(this, 'GetConfigLambdaName', {
      value: getConfig.function.functionName,
      description:
        'Lambda function name for accessing flow configs from Connect',
    });
  }

  createUserPoolClient(): UserPoolClient {
    const { prefix, cognito } = this.props;

    const domains = ['http://localhost:3000', this.appUrl];

    const oAuth = {
      callbackUrls: domains.map((x) => `${x}/popup.html`),
      logoutUrls: domains,
    };
    const client = new UserPoolClient(this, 'UserPoolClient', {
      userPoolClientName: prefix,
      userPool: this.userPool,
      supportedIdentityProviders: cognito.ssoProviderName
        ? [UserPoolClientIdentityProvider.custom(cognito.ssoProviderName)]
        : [UserPoolClientIdentityProvider.COGNITO],
      generateSecret: false,
      oAuth,
    });

    new cdk.CfnOutput(this, 'UserPoolClientId', {
      value: client.userPoolClientId,
    });
    return client;
  }

  /**
   * Create Cognito User Groups for role-based access control
   */
  createUserPoolGroups(): void {
    // FlowConfigAdmin - Full CRUD access
    new CfnUserPoolGroup(this, 'FlowConfigAdminGroup', {
      userPoolId: this.userPool.userPoolId,
      groupName: 'FlowConfigAdmin',
      description:
        'Full administrative access to all flow configs - can create, read, update, and delete flow configs and all their properties',
      precedence: 1,
    });

    // FlowConfigEdit - Edit variable/prompt values only
    new CfnUserPoolGroup(this, 'FlowConfigEditGroup', {
      userPoolId: this.userPool.userPoolId,
      groupName: 'FlowConfigEdit',
      description:
        'Edit access to flow configs - can read and modify variable values and prompt content but cannot add/remove fields or delete configs',
      precedence: 2,
    });

    // FlowConfigRead - Read-only access
    new CfnUserPoolGroup(this, 'FlowConfigReadGroup', {
      userPoolId: this.userPool.userPoolId,
      groupName: 'FlowConfigRead',
      description:
        'Read-only access to all flow configs for reporting and reference purposes',
      precedence: 3,
    });
  }

  /**
   * Associate FlowConfig as Agent Workspace app
   */
  associate3pApp() {
    const {
      props: { prefix, connectInstanceArn, associate3pApp = true },
      appUrl: url,
    } = this;

    if (!associate3pApp) {
      return;
    }

    let namespace = `cxbuilder.${prefix}`;
    if (namespace.length > 32 && !cdk.Token.isUnresolved(namespace)) {
      namespace = namespace.substring(0, 32);
    }

    const app = new CfnApplication(this, '3pApp', {
      name: this.props.prefix,
      description:
        'Agent Workspace app for configuring contact flow variables and prompts',
      namespace,
      applicationSourceConfig: {
        externalUrlConfig: {
          accessUrl: url,
        },
      },
      // docs: https://docs.aws.amazon.com/connect/latest/adminguide/3p-apps-events-requests.html
      permissions: [
        'User.Details.View',
        'User.Configuration.View',
        'User.Status.View',
        'Contact.Details.View',
        'Contact.CustomerDetails.View',
        'Contact.Variables.View',
      ],
    });

    const association = new CfnIntegrationAssociation(
      this,
      '3pAppAssociation',
      {
        instanceId: connectInstanceArn,
        integrationType: 'APPLICATION',
        integrationArn: app.attrApplicationArn,
      }
    );

    const provider = new SecurityProfileProvider(
      this,
      'SecurityProfileProvider',
      {
        connectInstanceArn,
      }
    );
    provider.node.addDependency(association);

    // Automatically associate with security profiles
    const securityProfiles = ['Admin'];
    for (const profile of securityProfiles) {
      provider.allowApplication(`Allow${profile}`, profile, namespace);
    }
  }

  /**
   * Create DynamoDB table with optional global table support, or refer to an existing one
   */
  private createTable(): dynamodb.ITable {
    const {
      prefix,
      prod = false,
      globalTable,
      existingTableArn,
      tableName = prefix,
      tableKeyArn,
      tableDeletionProtection: deletionProtection = prod,
      tableRemovalPolicy: removalPolicy = prod
        ? cdk.RemovalPolicy.RETAIN
        : cdk.RemovalPolicy.DESTROY,
    } = this.props;
    const encryptionKey = tableKeyArn
      ? Key.fromKeyArn(this, 'TableKey', tableKeyArn)
      : undefined;

    if (globalTable?.replicaKeyArns && !tableKeyArn) {
      throw new Error('globalTable.replicaKeyArns also needs tableKeyArn');
    }

    if (existingTableArn) {
      const conflicts = (
        [
          'globalTable',
          'tableName',
          'tableRemovalPolicy',
          'tableDeletionProtection',
        ] as const
      ).filter((name) => this.props[name] !== undefined);
      if (conflicts.length > 0) {
        throw new Error(
          `The stack does not manage the table in existingTableArn, so these have no effect: ${conflicts.join(', ')}`
        );
      }
      return dynamodb.Table.fromTableAttributes(this, 'Table', {
        tableArn: existingTableArn,
        encryptionKey,
      });
    }

    if (globalTable && !globalTable.isPrimaryRegion) {
      // Secondary region references existing global table
      return dynamodb.Table.fromTableAttributes(this, 'Table', {
        tableArn: `arn:aws:dynamodb:${this.region}:${this.account}:table/${tableName}`,
        encryptionKey,
      });
    }

    // Single-region table, or the primary region of a global table
    const table = new dynamodb.TableV2(this, 'Table', {
      tableName,
      partitionKey: {
        name: 'id',
        type: dynamodb.AttributeType.STRING,
      },
      billing: dynamodb.Billing.onDemand(),
      pointInTimeRecoverySpecification: {
        pointInTimeRecoveryEnabled: true,
      },
      deletionProtection,
      removalPolicy,
      encryption: encryptionKey
        ? dynamodb.TableEncryptionV2.customerManagedKey(
            encryptionKey,
            globalTable?.replicaKeyArns
          )
        : undefined,
    });
    for (const region of globalTable?.replicaRegions ?? []) {
      table.addReplica({
        region,
        deletionProtection,
        pointInTimeRecoverySpecification: {
          pointInTimeRecoveryEnabled: true,
        },
      });
    }
    return table;
  }

  /**
   * Resolve VPC configuration string IDs to CDK objects
   */
  private resolveVpcConfig(vpcConfig: LambdaVpcConfig): ResolvedVpcConfig {
    const { vpcId, securityGroupIds, subnetIds } = vpcConfig;

    // Resolve VPC
    const vpc = ec2.Vpc.fromLookup(this, 'ResolvedVpc', { vpcId });

    // Resolve Lambda security groups
    const lambdaSecurityGroups = securityGroupIds.map((sgId, index) =>
      ec2.SecurityGroup.fromSecurityGroupId(
        this,
        `LambdaSecurityGroup${index}`,
        sgId
      )
    );

    // Resolve private subnets
    const privateSubnets = subnetIds.map((subnetId, index) =>
      ec2.Subnet.fromSubnetId(this, `PrivateSubnet${index}`, subnetId)
    );

    return {
      vpc,
      lambdaSecurityGroups,
      privateSubnets,
    };
  }
}
