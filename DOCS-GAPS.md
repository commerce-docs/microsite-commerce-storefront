> **Total gaps: 76**

# Documentation Gaps — Storefront Drop-ins
> Generated: 2026-12-22
> Source: Dropins AI Tools registry vs microsite MDX files

## storefront-order (53 gaps)

### Phantom Functions
Functions documented in MDX but not found in the registry.

| Function |
|---|
| `getOrderInvoices` |

### Phantom Dictionary Keys
i18n keys documented in dictionary.mdx but not found in the registry.

| Key |
|---|
| `Order.OrderInvoices.emptyState` |
| `Order.OrderInvoices.title` |
| `Order.OrderInvoices.invoiceNumber` |
| `Order.OrderInvoices.itemsCount.singular` |
| `Order.OrderInvoices.itemsCount.plural` |
| `Order.OrderInvoices.loadError.heading` |
| `Order.OrderInvoices.loadError.description` |
| `Order.InvoiceDetails.backToOrderDetails` |
| `Order.InvoiceDetails.downloadPdf` |
| `Order.InvoiceDetails.invoiceNumberLabel` |
| `Order.InvoiceDetails.orderNumber` |
| `Order.InvoiceDetails.orderDate` |
| `Order.InvoiceDetails.paymentMethod` |
| `Order.InvoiceDetails.status` |
| `Order.InvoiceDetails.billingAddress` |
| `Order.InvoiceDetails.shippingAddress` |
| `Order.InvoiceDetails.pdf.invoiceNumber` |
| `Order.InvoiceDetails.pdf.status` |
| `Order.InvoiceDetails.pdf.orderNumber` |
| `Order.InvoiceDetails.pdf.orderDate` |
| `Order.InvoiceDetails.pdf.soldTo` |
| `Order.InvoiceDetails.pdf.shipTo` |
| `Order.InvoiceDetails.pdf.telephone` |
| `Order.InvoiceDetails.pdf.paymentMethod` |
| `Order.InvoiceDetails.pdf.shippingMethod` |
| `Order.InvoiceDetails.pdf.totalShippingCharges` |
| `Order.InvoiceDetails.pdf.products` |
| `Order.InvoiceDetails.pdf.sku` |
| `Order.InvoiceDetails.pdf.price` |
| `Order.InvoiceDetails.pdf.quantity` |
| `Order.InvoiceDetails.pdf.tax` |
| `Order.InvoiceDetails.pdf.subtotal` |
| `Order.InvoiceDetails.pdf.totalsSubtotal` |
| `Order.InvoiceDetails.pdf.totalsTax` |
| `Order.InvoiceDetails.pdf.discounts` |
| `Order.InvoiceDetails.pdf.shipping` |
| `Order.InvoiceDetails.pdf.grandTotal` |
| `Order.InvoiceDetails.items.productName` |
| `Order.InvoiceDetails.items.sku` |
| `Order.InvoiceDetails.items.price` |
| `Order.InvoiceDetails.items.qtyInvoiced` |
| `Order.InvoiceDetails.items.tax` |
| `Order.InvoiceDetails.items.subtotal` |
| `Order.InvoiceDetails.totals.subtotal` |
| `Order.InvoiceDetails.totals.discounts` |
| `Order.InvoiceDetails.totals.tax` |
| `Order.InvoiceDetails.totals.shipping` |
| `Order.InvoiceDetails.totals.grandTotal` |
| `Order.InvoiceDetails.notFound.heading` |
| `Order.InvoiceDetails.notFound.description` |
| `Order.InvoiceDetails.loadError.heading` |
| `Order.InvoiceDetails.loadError.description` |

## storefront-payment-services (2 gaps)

### Missing Props
Props present in the registry but absent from the container MDX file.

| Container | Prop | Type |
|---|---|---|
| `GooglePay` | `location` | `PaymentLocation` |
| `PayPalButtons` | `location` | `PaymentLocation` |

## storefront-recommendations (2 gaps)

### Missing Slots
Slots present in the registry but absent from slots.mdx.

| Container | Slot |
|---|---|
| `ProductList` | `Rating` |

### Missing Props
Props present in the registry but absent from the container MDX file.

| Container | Prop | Type |
|---|---|---|
| `ProductList` | `showRatings` | `boolean (optional)` |

## storefront-requisition-list (19 gaps)

### Phantom Props
Props documented in MDX but not found in the registry. Verify whether these are valid props or should be removed.

| Container | Prop |
|---|---|
| `RequisitionListHeader` | `getProductData` |

### Phantom Functions
Functions documented in MDX but not found in the registry.

| Function |
|---|
| `getAllRequisitionListItems` |
| `loadRequisitionListData` |
| `enrichRequisitionList` |

### Phantom Dictionary Keys
i18n keys documented in dictionary.mdx but not found in the registry.

| Key |
|---|
| `RequisitionList.RequisitionListAlert.errorExport` |
| `RequisitionList.RequisitionListView.actionExport` |
| `RequisitionList.RequisitionListView.statusExporting` |
| `RequisitionList.RequisitionListView.actionPrint` |
| `RequisitionList.RequisitionListView.statusPrinting` |
| `RequisitionList.RequisitionListView.printWarning` |
| `RequisitionList.RequisitionListView.printRecovery` |
| `RequisitionList.RequisitionListView.actionRecoverPrint` |
| `RequisitionList.RequisitionListView.printError` |
| `RequisitionList.RequisitionListPrint.itemCount` |
| `RequisitionList.RequisitionListPrint.itemsCount` |
| `RequisitionList.RequisitionListPrint.item` |
| `RequisitionList.RequisitionListPrint.table` |
| `RequisitionList.RequisitionListPrint.unavailable` |
| `RequisitionList.RequisitionListPrint.imageUnavailable` |
