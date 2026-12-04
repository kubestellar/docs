# Setting up KubeStellar

"Setup" is a porous grouping of some of the steps in [the full outline](/docs/user-guide/guide-overview#the-full-story), and comprises the following. Also, bear in mind the [Setup limitations](/docs/user-guide/general-setup/setup-limitations).

- Install software prerequisites. See [prerequisites](/docs/user-guide/general-setup/prerequisites).
- KubeFlex Hosting cluster
    - Acquire the ability to use a Kubernetes cluster to serve as the [KubeFlex](https://github.com/kubestellar/kubeflex/) hosting cluster. See [Acquire cluster for KubeFlex hosting](/docs/user-guide/general-setup/kubeflex-hosting-cluster/acquire-cluster-for-kubeflex-hosting).
    - [Initialize that cluster as a KubeFlex hosting cluster](/docs/user-guide/general-setup/kubeflex-hosting-cluster/initialize-kubeflex-hosting-cluster).
- Core Spaces
    - Create an [Inventory and Transport Space](/docs/user-guide/general-setup/core-spaces/inventory-and-transport-spaces) (ITS).
    - Create a [Workload Description Space](/docs/user-guide/general-setup/core-spaces/workload-description-spaces) (WDS).
- [Core Helm Chart](/docs/user-guide/general-setup/core-helm-chart) (covering three of the above topics).
- Workload Execution Clusters
    - Create a [Workload Execution Cluster](/docs/user-guide/general-setup/workload-execution-clusters/about-workload-execution-clusters) (WEC).
    - [Register the WEC in the ITS](/docs/user-guide/general-setup/workload-execution-clusters/register-a-workload-execution-cluster).
