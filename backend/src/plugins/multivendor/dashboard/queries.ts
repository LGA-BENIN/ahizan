export const GET_VENDORS = `
    query GetVendors($options: VendorListOptions, $search: String) {
        vendors(options: $options, search: $search) {
            items {
                id
                createdAt
                name
                status
                zone
                rating
                walletBalance
                allowNegativeBalance
            }
            totalItems
        }
    }
`;

export const GET_VENDOR_DETAIL = `
    query GetVendorDetail($id: ID!) {
        vendor(id: $id) {
            id
            createdAt
            updatedAt
            name
            status
            email
            phoneNumber
            address
            description
            zone
            deliveryInfo
            returnPolicy
            commissionRate
            rating
            ratingCount
            type
            verificationStatus
            rejectionReason
            suspensionReason
            walletBalance
            allowNegativeBalance
            rccmNumber
            ifuNumber
            idCardNumber
            website
            facebook
            instagram
            paymentMethod
            mobileMoneyProvider
            mobileMoneyNumber
            bankName
            bankAccountNumber
            latitude
            longitude
            logo {
                id
                preview
                source
            }
            coverImage {
                id
                preview
                source
            }
            rccmFile {
                id
                preview
                source
            }
            ifuFile {
                id
                preview
                source
            }
            idCardFile {
                id
                preview
                source
            }
            products {
                id
                name
                enabled
                featuredAsset {
                    id
                    preview
                }
                variants {
                    id
                    price
                }
            }
            orders {
                id
                code
                state
                createdAt
                totalWithTax
                currencyCode
                customFields {
                    paymentStatus
                    sellerStatus
                    adminStatus
                    commissionAmount
                }
            }
        }
    }
`;

export const UPDATE_VENDOR = `
    mutation UpdateVendor($id: ID!, $input: UpdateVendorInput!) {
        updateVendor(id: $id, input: $input) {
            id
            name
            commissionRate
            updatedAt
        }
    }
`;

export const UPDATE_VENDOR_STATUS = `
    mutation UpdateVendorStatus($id: ID!, $status: String!, $reason: String) {
        updateVendorStatus(id: $id, status: $status, reason: $reason) {
            id
            status
        }
    }
`;

export const GET_PRODUCTS = `
    query GetProducts($options: ProductListOptions) {
        products(options: $options) {
            items {
                id
                createdAt
                updatedAt
                name
                slug
                enabled
                customFields {
                    vendor {
                        id
                        name
                        status
                        zone
                        logo {
                            preview
                        }
                    }
                    approvalStatus
                    rejectionReason
                }
                featuredAsset {
                    id
                    preview
                }
                variants {
                    id
                    price
                    currencyCode
                    stockLevel
                    customFields {
                        onPromotion
                        promotionalPrice
                        compareAtPrice
                    }
                }
            }
            totalItems
        }
    }
`;

export const CREDIT_VENDOR_WALLET = `
    mutation CreditVendorWallet($vendorId: ID!, $amount: Int!, $note: String) {
        creditVendorWallet(vendorId: $vendorId, amount: $amount, note: $note) {
            id
            walletBalance
        }
    }
`;

export const DEBIT_VENDOR_WALLET = `
    mutation DebitVendorWallet($vendorId: ID!, $amount: Int!, $note: String) {
        debitVendorWallet(vendorId: $vendorId, amount: $amount, note: $note) {
            id
            walletBalance
        }
    }
`;

export const SET_VENDOR_ALLOW_NEGATIVE_BALANCE = `
    mutation SetVendorAllowNegativeBalance($vendorId: ID!, $allow: Boolean!) {
        setVendorAllowNegativeBalance(vendorId: $vendorId, allow: $allow) {
            id
            allowNegativeBalance
        }
    }
`;

export const GET_COLLECTIONS = `
    query GetCollections($options: CollectionListOptions) {
        collections(options: $options) {
            items {
                id
                name
                slug
                parent {
                    id
                    name
                }
            }
        }
    }
`;

export const DELETE_VENDOR = `
    mutation DeleteVendor($id: ID!, $deleteProducts: Boolean!, $deleteOrders: Boolean!) {
        deleteVendor(id: $id, deleteProducts: $deleteProducts, deleteOrders: $deleteOrders)
    }
`;

export const DELETE_PRODUCT = `
    mutation DeleteProduct($id: ID!) {
        deleteProduct(id: $id) {
            result
            message
        }
    }
`;

export const CREATE_VENDOR = `
    mutation CreateVendor($input: CreateVendorInput!) {
        createVendor(input: $input) {
            id
            name
        }
    }
`;

export const ADMIN_SYNC_PRODUCT_VARIANT_NAMES = `
    mutation AdminSyncProductVariantNames($productId: ID!) {
        adminSyncProductVariantNames(productId: $productId)
    }
`;

export const GET_CMS_COLLECTIONS_TREE = `
    query GetCmsCollectionsTree {
        cmsCollectionsTree {
            id
            name
            slug
            children {
                id
                name
                slug
                children {
                    id
                    name
                    slug
                }
            }
        }
    }
`;

export const GET_FACETS = `
    query GetFacets($options: FacetListOptions) {
        facets(options: $options) {
            items {
                id
                name
                code
                values {
                    id
                    name
                    code
                }
            }
            totalItems
        }
    }
`;




