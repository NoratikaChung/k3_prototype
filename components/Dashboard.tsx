// --- DocumentAnalysisFunction/index.ts ---

import { app, InvocationContext, input, output } from "@azure/functions";
import { DocumentAnalysisClient, AzureKeyCredential } from "@azure/ai-document-intelligence";
import { Pool } from 'pg';

// Initialize clients outside the main function for better performance
const docIntelClient = new DocumentAnalysisClient(process.env.DOC_AI_ENDPOINT, new AzureKeyCredential(process.env.DOC_AI_KEY));
const pgPool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

export async function processDocument(blob: Buffer, context: InvocationContext): Promise<void> {
    context.log(`Blob was uploaded with size ${blob.length} bytes`);

    try {
        // 1. Analyze the document using the prebuilt invoice model
        const poller = await docIntelClient.beginAnalyzeDocument("prebuilt-invoice", blob);
        const { documents } = await poller.pollUntilDone();

        const invoice = documents && documents[0];
        if (!invoice) {
            context.log.error("Failed to extract any invoice from the document.");
            return;
        }

        // 2. Extract the relevant fields
        const vendorName = invoice.fields.VendorName?.content;
        const invoiceTotal = invoice.fields.InvoiceTotal?.content;
        const documentId = context.triggerMetadata.name; // Assuming blob name is the document ID

        // 3. Update the database
        const query = 'UPDATE Documents SET vendor_name = $1, invoice_total = $2, upload_status = $3 WHERE storage_blob_name = $4';
        await pgPool.query(query, [vendorName, invoiceTotal, 'Processed', documentId]);

        context.log(`Successfully processed document ${documentId} for vendor ${vendorName}.`);

    } catch (error) {
        context.log.error("An error occurred during document processing:", error);
        // Here we would add logic to update the document status to 'Failed'
    }
}

// Configure the function to be triggered by a blob upload
app.storageBlob('processDocument', {
    path: 'documents/{name}', // Watches the 'documents' container for any new file
    connection: 'AzureWebJobsStorage' // Uses the storage account linked to the Function App
});