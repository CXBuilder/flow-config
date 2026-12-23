# Change Log

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## 2.5.0 (2026-12-23)

- sam.frederick
  - Scope the API Gateway invoke permissions to this REST API.
  - Event logging is now off by default. Set the new `logEvents` prop to `true` to turn it on; sign-in tokens are redacted.

## 2.4.1 (2026-12-23)

- sam.frederick
  - Fix flow configs missing from the list once the table holds more than 1 MB.

## 2.4.0 (2026-12-23)

- sam.frederick
  - Work with existing resources, see [Using Existing Resources](./docs/Importing.md). Defaults are unchanged.
    - `tableName` and `existingTableArn`: name the table, or use one that exists
    - `tableRemovalPolicy` and `tableDeletionProtection`: control the table without `prod`
    - `tableKeyArn` and `globalTable.replicaKeyArns`: encrypt the table with your own KMS keys
    - `createCognitoGroups: false`: do not create the Cognito groups
  - Deleting the stack leaves access of the Admin security profile to the app if the profile had it before the stack.

## 2.3.3 (2026-12-23)

- sam.frederick
  - Fix paging of a security profile's applications: the page token was not sent, so a second page would have repeated the first one forever.

## 2.3.2 (2026-11-02)

- sam.frederick
  - Package homepage and README now link to https://cxbuilder.ai.

## 2.3.1 (2026-04-30)

- ivan.bliskavka
  - Fix bug with package.json, use `prepare` instead of `postinstall`

## 2.3.0 (2026-04-28)

- ivan.bliskavka
  - Refactored log group creation to use `func.functionName` (post-creation) to prevent "resource already exists" conflicts when `useCdkManagedLogGroup` is enabled
  - Disabled `@aws-cdk/aws-lambda:useCdkManagedLogGroup` at stack context level to avoid double log group creation
  - Removed manual `AWSLambdaBasicExecutionRole` / `AWSLambdaVPCAccessExecutionRole` policy attachment — CDK attaches these automatically
  - Removed `logRetention` from `CreateLambdaProps` interface (was silently ignored)
  - Added unit tests to confirm CDK auto-attaches correct execution role policies for VPC and non-VPC Lambdas
  - Cleaned up synth-time warnings and updated dependencies

## 2.2.3 (2026-04-02)

- jeff.modzel
  - Bugfix: CloudWatch LogGroup creation for Lambda Functions

## 2.2.2 (2026-01-05)

- sfred
  - Updated all backend and frontend npm dependencies to latest minor versions
  - Backend: AWS SDK v3.962.0, constructs 10.4.4, jsii 5.9.22, and more
  - Frontend: React 19.2.3, Cloudscape 3.0.1167, Vite 6.4.1, and more

## 2.2.1 (2025-12-16)

- ivan.bliskavka
  - CICD: Automatically create GitHub releases

## 2.2.0 (2025-12-02)

- sebastian.russo
  - Admins can control the variable type
- ivan.bliskavka
  - Added role based user guides

## 2.1.1 (2025-10-08)

- ivan.bliskavka
  - Fixed `associate3pApp` prop reference in `associate3pApp()` method to properly read from props
  - Added Unit tests for FlowConfigStack to verify `associate3pApp` configuration behavior

## 2.1.0 (2025-10-08)

- ivan.bliskavka
  - Added `associate3pApp` stack prop which allow you turn off the automatic Agent Workspace app association

## 2.0.0 (2025-07-30)

- ivan.bliskavka
  - Add an admin page where users can select available locale an available voice ids.
  - Add ability to import/export configs
  - Fix Private API GW URL
  - Sort flows/prompts/variables by name
  - Add ability to remove CXBuilder branding from frontend

### v2.0.0 Breaking Changes

- Changed DDB from `Table` to `TableV2` to better support ACGR
  - Mitigation: **Backup existing Flow Config table and delete it. Deploy the new version of the app. Restore your table backup.**
- Removed the `-get-config` suffix from the Amazon Connect lambda to reduce function name length. Lambda name now matches the app prefix.
  - Mitigation: Update your flows accordingly
- Use `event.Details.ContactData.LanguageCode` instead of `event.Details.ContactData.Attributes.lang`
  - Mitigation: take advantage fo the LanguageCode feature instead of using a `lang` attribute
  - The `lang` parameter is still available for backwards compatibility - will be removed in a future version
- Split VPC configuration parameters into: `apiVpcConfig` and `lambdaVpcConfig`
  - Mitigation: migrate to the new props

## 1.1.0 (2025-06-23)

- ivan.bliskavka
  - Role-based access control (RBAC) using Amazon Cognito User Groups
  - Three permission levels: FlowConfigAdmin, FlowConfigEdit, and FlowConfigRead
  - Backend permission validation for all API endpoints
  - Frontend UI adapts based on user permissions
  - Read-only mode for users without edit access
  - Access denied screen for users without any FlowConfig permissions
  - Replaced placeholder permission system with full Cognito Groups implementation
  - FlowConfigEdit users can add languages to prompts but cannot remove existing ones
  - FlowConfigEdit users can add/remove channels but cannot modify structure
  - Preview functionality remains available to all permission levels

## 1.0.2 (2025-06-20)

- ivan.bliskavka
  - Converted to `SpecRestApi` because `@aws-solutions-constructs/aws-openapigateway-lambda` is not compatible with `Role.customizeRoles`

## 1.0.0 (2025-06-18)

- ivan.bliskavka
  - Initial NPM package release of @cxbuilder/flow-config
  - AWS CDK constructs for Amazon Connect FlowConfig infrastructure
  - InfrastructureStack for deploying serverless architecture
  - Lambda functions for CRUD operations on flow configurations
  - DynamoDB integration for configuration storage
  - API Gateway with OpenAPI specification
  - VPC endpoints for secure access
  - Integration with Amazon Polly for text-to-speech preview
  - React frontend with CloudScape Design System
  - TypeScript definitions and API models
  - Comprehensive documentation and examples
  - Serverless architecture with AWS Lambda and DynamoDB
  - Multi-language prompt support
  - Real-time speech preview functionality
  - Secure authentication with Amazon Connect and Cognito
  - Variable and prompt management interface
