import * as cdk from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import {
  FlowConfigStack,
  FlowConfigStackProps,
} from '../infrastructure/FlowConfigStack';
import { dependenciesOf } from './importClosure';

describe('FlowConfigStack', () => {
  const minimalProps = {
    prefix: 'test-flow-config',
    cognito: {
      userPoolId: 'us-east-1_test123',
      domain: 'test.example.com',
    },
    connectInstanceArn:
      'arn:aws:connect:us-east-1:123456789012:instance/test-instance',
    alertEmails: ['test@example.com'],
  };

  describe('associate3pApp configuration', () => {
    it('should not create App Integration when when associate3pApp is false', () => {
      // GIVEN
      const app = new cdk.App();

      // WHEN
      const stack = new FlowConfigStack(app, 'TestStack', {
        ...minimalProps,
        associate3pApp: false,
      });

      // THEN
      const template = Template.fromStack(stack);
      template.resourceCountIs('AWS::AppIntegrations::Application', 0);

      // Should have lambda integration
      template.resourceCountIs('AWS::Connect::IntegrationAssociation', 1);
    });

    it('should create App Integration when associate3pApp is true', () => {
      // GIVEN
      const app = new cdk.App();

      // WHEN
      const stack = new FlowConfigStack(app, 'TestStack', {
        ...minimalProps,
        associate3pApp: true,
      });

      // THEN
      const template = Template.fromStack(stack);
      template.resourceCountIs('AWS::AppIntegrations::Application', 1);
      template.hasResourceProperties('AWS::Connect::IntegrationAssociation', {
        IntegrationType: 'APPLICATION',
      });
    });

    it('should create App Integration by default (when associate3pApp is undefined)', () => {
      // GIVEN
      const app = new cdk.App();

      // WHEN
      const stack = new FlowConfigStack(app, 'TestStack', minimalProps);

      // THEN
      const template = Template.fromStack(stack);
      template.resourceCountIs('AWS::AppIntegrations::Application', 1);
      template.hasResourceProperties('AWS::Connect::IntegrationAssociation', {
        IntegrationType: 'APPLICATION',
      });
    });
  });

  const synth = (props: Partial<FlowConfigStackProps> = {}) => {
    const stack = new FlowConfigStack(new cdk.App(), 'TestStack', {
      ...minimalProps,
      env: { account: '123456789012', region: 'us-east-1' },
      ...props,
    });
    return { stack, template: Template.fromStack(stack) };
  };
  const GLOBAL_TABLE = 'AWS::DynamoDB::GlobalTable';
  const keyArn = 'arn:aws:kms:us-east-1:123456789012:key/abc';

  const replicaKeyArn = 'arn:aws:kms:us-west-2:123456789012:key/def';

  it('gives the security profile function time to wait out throttling', () => {
    const { stack, template } = synth();
    const fn = stack.node
      .findChild('SecurityProfileProvider')
      .node.findChild('HandlerFunction').node.defaultChild as cdk.CfnElement;
    expect(
      template.toJSON().Resources[stack.getLogicalId(fn)].Properties.Timeout
    ).toBe(600);
  });

  describe('table', () => {
    it('keeps its defaults', () => {
      const { template } = synth();
      template.hasResource(GLOBAL_TABLE, {
        DeletionPolicy: 'Delete',
        Properties: {
          TableName: 'test-flow-config',
          Replicas: [{ DeletionProtectionEnabled: false }],
        },
      });
    });

    it('is protected with prod', () => {
      synth({ prod: true }).template.hasResource(GLOBAL_TABLE, {
        DeletionPolicy: 'Retain',
        Properties: { Replicas: [{ DeletionProtectionEnabled: true }] },
      });
    });

    it('takes a name, retention and deletion protection of its own', () => {
      synth({
        tableName: 'acme-flow-configs',
        tableRemovalPolicy: cdk.RemovalPolicy.RETAIN,
        tableDeletionProtection: true,
      }).template.hasResource(GLOBAL_TABLE, {
        DeletionPolicy: 'Retain',
        Properties: {
          TableName: 'acme-flow-configs',
          Replicas: [{ DeletionProtectionEnabled: true }],
        },
      });
    });

    it('takes a customer managed key and lets the app use it', () => {
      const { template } = synth({
        tableKeyArn: keyArn,
      });
      template.hasResourceProperties(GLOBAL_TABLE, {
        SSESpecification: { SSEEnabled: true, SSEType: 'KMS' },
        Replicas: [{ SSESpecification: { KMSMasterKeyId: keyArn } }],
      });
      expect(JSON.stringify(template.findResources('AWS::IAM::Policy'))).toContain(
        keyArn
      );
    });

    it('can be imported: it depends on nothing in the stack', () => {
      const { template } = synth({
        prod: true,
        tableKeyArn: keyArn,
        globalTable: {
          isPrimaryRegion: true,
          replicaRegions: ['us-west-2'],
          replicaKeyArns: { 'us-west-2': replicaKeyArn },
        },
      });
      expect(dependenciesOf(template, GLOBAL_TABLE)).toEqual([]);
    });

    it('applies name and protection to a global table', () => {
      const globalTable = { isPrimaryRegion: true, replicaRegions: ['us-west-2'] };
      synth({
        tableName: 'acme-flow-configs',
        tableDeletionProtection: true,
        globalTable,
      }).template.hasResourceProperties(GLOBAL_TABLE, {
        TableName: 'acme-flow-configs',
        Replicas: [
          { Region: 'us-west-2', DeletionProtectionEnabled: true },
          { Region: 'us-east-1', DeletionProtectionEnabled: true },
        ],
      });
    });

    it('is referenced by name in a secondary region, with its key', () => {
      const { stack, template } = synth({
        tableName: 'acme-flow-configs',
        tableKeyArn: keyArn,
        globalTable: { isPrimaryRegion: false },
      });
      template.resourceCountIs(GLOBAL_TABLE, 0);
      expect(stack.table.tableArn).toBe(
        'arn:aws:dynamodb:us-east-1:123456789012:table/acme-flow-configs'
      );
      expect(JSON.stringify(template.findResources('AWS::IAM::Policy'))).toContain(
        keyArn
      );
    });

    it('can be one that exists', () => {
      const existingTableArn =
        'arn:aws:dynamodb:us-east-1:123456789012:table/acme-flow-configs';
      const { template } = synth({
        existingTableArn,
        tableKeyArn: keyArn,
        prod: true,
      });
      template.resourceCountIs(GLOBAL_TABLE, 0);
      template.hasResourceProperties('AWS::Lambda::Function', {
        Environment: {
          Variables: { FLOW_CONFIGS_TABLE_NAME: 'acme-flow-configs' },
        },
      });
      expect(JSON.stringify(template.findResources('AWS::IAM::Policy'))).toContain(
        keyArn
      );
      expect(() => synth({ existingTableArn, tableName: 'other' })).toThrow(
        /tableName/
      );
    });
  });

  describe('Cognito groups', () => {
    it('are created by default and can be imported', () => {
      const { template } = synth();
      template.resourceCountIs('AWS::Cognito::UserPoolGroup', 3);
      expect(dependenciesOf(template, 'AWS::Cognito::UserPoolGroup')).toEqual(
        []
      );
    });

    it('can be left out', () => {
      synth({ createCognitoGroups: false }).template.resourceCountIs(
        'AWS::Cognito::UserPoolGroup',
        0
      );
    });
  });

  describe('API Gateway invoke permissions', () => {
    it('should let only this REST API invoke the API functions', () => {
      const stack = new FlowConfigStack(new cdk.App(), 'TestStack', minimalProps);
      const template = Template.fromStack(stack);
      const [restApiId] = Object.keys(
        template.findResources('AWS::ApiGateway::RestApi')
      );

      const permissions = Object.values(
        template.findResources('AWS::Lambda::Permission', {
          Properties: { Principal: 'apigateway.amazonaws.com' },
        })
      );
      expect(permissions).toHaveLength(6);
      for (const { Properties } of permissions) {
        expect(JSON.stringify(Properties.SourceArn)).toContain(
          `{"Ref":"${restApiId}"},"/*/*/*"`
        );
      }
    });
  });

  describe('logEvents', () => {
    const logEventValues = (logEvents?: boolean) => {
      const stack = new FlowConfigStack(new cdk.App(), 'TestStack', {
        ...minimalProps,
        prod: true,
        logEvents,
      });
      const functions = Template.fromStack(stack).findResources(
        'AWS::Lambda::Function'
      );
      return Object.values(functions)
        .map((f) => f.Properties.Environment?.Variables?.POWERTOOLS_LOGGER_LOG_EVENT)
        .filter((value) => value !== undefined);
    };

    it('should be off by default', () => {
      expect(new Set(logEventValues())).toEqual(new Set(['false']));
    });

    it('should turn event logging on', () => {
      expect(new Set(logEventValues(true))).toEqual(new Set(['true']));
    });
  });
});
