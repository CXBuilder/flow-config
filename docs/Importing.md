# Using Existing Resources

FlowConfig can work with a table, Cognito groups and an identity provider that you already have. There are two ways:

- **Reference** a resource: the stack uses it and never changes or deletes it.
- **Import** a resource with `cdk import`: the stack takes over the live resource without recreating it.

## Reference

| Resource          | How                                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------ |
| Table             | `existingTableArn`. Partition key: `id` (string). With a customer managed key, also `tableKeyArn`.      |
| Cognito groups    | `createCognitoGroups: false`. The app needs `FlowConfigAdmin`, `FlowConfigEdit` and `FlowConfigRead`.  |
| Identity provider | `cognito.ssoProviderName`                                                                              |

A user pool can hold each group only once. When several FlowConfig stacks share a pool, let one stack create the groups and set `createCognitoGroups: false` on the others.

## Import

Import before the first deployment of the stack.

1. Set the properties so that they match the live resources:

   ```typescript
   new FlowConfigStack(app, 'FlowConfigStack', {
     prefix: 'acme',
     tableName: 'acme-flow-configs',
     prod: true,
     // Only if a customer managed key encrypts the live table
     tableKeyArn: 'arn:aws:kms:us-east-1:YOUR_ACCOUNT_ID:key/YOUR_KEY_ID',
     // ...
   });
   ```

2. **Set `prod: true` first.** Without it, deleting the stack deletes the table with all its configurations, and a later update can turn deletion protection off. If you do not want `prod` for the whole stack, set `tableRemovalPolicy: RemovalPolicy.RETAIN` and `tableDeletionProtection: true`.
3. Turn on deletion protection on the live table, and point-in-time recovery, before the import:

   ```bash
   aws dynamodb update-table --table-name acme-flow-configs --deletion-protection-enabled
   aws dynamodb update-continuous-backups --table-name acme-flow-configs \
     --point-in-time-recovery-specification PointInTimeRecoveryEnabled=true
   ```

   Declaring them in code is not enough: an import does not change the table, and the deployment after it does not either.
4. Run `cdk synth` and find the logical IDs of the resources in the template. Map them to the live resources in a file:

   ```json
   {
     "TableCD117FA1": { "TableName": "acme-flow-configs" },
     "FlowConfigAdminGroup": { "UserPoolId": "us-east-1_YourPoolId", "GroupName": "FlowConfigAdmin" }
   }
   ```

   | Resource      | Type                           | Identifier                  |
   | ------------- | ------------------------------ | --------------------------- |
   | Table         | `AWS::DynamoDB::GlobalTable`   | `TableName`                 |
   | Cognito group | `AWS::Cognito::UserPoolGroup`  | `UserPoolId` and `GroupName` |

5. Run `cdk import FlowConfigStack --resource-mapping <file>`. It imports only the resources in the file.
6. Run drift detection on the stack, and resolve every difference before you go on. **A deployment does not fix them:** CloudFormation takes the settings in the imported template as already applied. Change your code to match the live resource, or change the live resource.
7. Run `cdk diff`, check that it replaces and deletes nothing you imported, then `cdk deploy`.

## What to watch for

- **Table settings.** The stack declares on-demand billing and point-in-time recovery. A stream, a time to live, tags or extra indexes on the live table are not in the template: a later update of the table can remove them.
- **Encryption.** Without `tableKeyArn`, the template says that DynamoDB owns the key, and a later update can move the table to it. If the live table uses the AWS managed key `alias/aws/dynamodb`, keep it with:

  ```typescript
  const table = stack.table.node.defaultChild as CfnGlobalTable;
  table.sseSpecification = { sseEnabled: true, sseType: 'KMS' };
  ```

- **Changing `tableName`** on a deployed stack creates an empty table with the new name.
- **Turning off `createCognitoGroups`** on a stack that created the groups deletes them, and with them who is a member. The groups have no deletion protection of their own.
- **Global tables.** List every replica in `replicaRegions`, with its key in `replicaKeyArns` if you use customer managed keys: a later update can remove a missing region from the table. Import the table in the stack of the primary region only. The other regions refer to it by name.

## What cannot be imported

The Lambda functions, the API, the Connect associations and the user pool client belong to the stack and are always created.

The stack gives the security profile `Admin` access to its app. If the profile already had that access, deleting the stack leaves it. This holds for access found when the stack is first deployed with version 2.4.0 or later.

Amazon Connect allows most API calls twice a second for the whole account and Region. If other work uses that up, the function that gives this access waits and tries again for up to 10 minutes, and the deployment takes longer.
